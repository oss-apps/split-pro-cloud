import { z } from 'zod/v4';

import { getMcpUrl, getRestBaseUrl } from './config';
import { API_ERROR_CODES, apiErrorSchema } from './errors';
import { type Operation } from './operation';
import { CREATED, OPERATIONS } from './operations';

type JsonSchema = Record<string, unknown>;

/** JSON Schema 2020-12 of a zod schema, as OpenAPI 3.1 and MCP take it. */
export const toJsonSchema = (schema: z.ZodType, io: 'input' | 'output'): JsonSchema => {
  const document = z.toJSONSchema(schema, {
    io,
    target: 'draft-2020-12',
    unrepresentable: 'any',
  }) as JsonSchema;
  delete document.$schema;
  return document;
};

const pathParams = (op: Operation) =>
  [...op.rest.path.matchAll(/\{(\w+)\}/g)].map((match) => match[1]!);

const errorCodesTable = Object.entries(API_ERROR_CODES)
  .map(
    ([code, info]) =>
      `| \`${code}\` | ${info.status} | ${info.retryable ? 'yes' : 'no'} | ${info.summary} |`,
  )
  .join('\n');

const DESCRIPTION = `Read and add expenses, balances, groups and settle-ups in SplitPro.

**Authentication.** Create an API key in SplitPro (Account > API & AI) and send it as \`Authorization: Bearer sp_…\`. Read-only keys can call every GET route and \`POST /expenses/preview\`.

**Money.** Amounts are decimal strings (\`"12.50"\`), never JSON numbers, with at most 2 decimals in every currency (SplitPro keeps every currency, JPY included, to the hundredth, like the app). Responses give every amount as \`{ currency, amount: "12.50", minor: 1250 }\`, where \`minor\` is hundredths of the currency unit (SplitPro stores every currency that way). SplitPro computes each person's share exactly; only exact splits take per-person amounts, and they must add up to the amount.

**Idempotency.** Send an \`Idempotency-Key\` header (e.g. a UUID) with every write and reuse it when you retry: the same key with the same body returns the first result (with \`Idempotent-Replayed: true\`) instead of doing it again; the same key with a different body is refused (\`idempotency_key_reused\`). Keys are kept for 24 hours.

**Errors.** Every error is \`{ "error": { "code", "message", "retryable", "retry_after_seconds"?, "details"? } }\` with the HTTP status below. \`Retry-After\` is set on 429.

| code | status | retryable | meaning |
| --- | --- | --- | --- |
${errorCodesTable}

**Rate limits.** Each key or connected app gets 120 calls a minute. Across all keys and apps, each account gets 300 calls a minute and 20,000 a day. Writes count as calls and are limited to 30 a minute, 500 an hour and 5,000 a day per account. Each account can create 50 new people an hour and 200 a day. Existing users do not count. Each account can upload 100 receipts in 24 hours and 500 in 30 days, including in the app.

The same operations are available to AI assistants as an MCP server at ${getMcpUrl()}.`;

const errorResponses = (op: Operation) => {
  const codes = (statuses: number[]) =>
    Object.entries(API_ERROR_CODES)
      .filter(([, info]) => statuses.includes(info.status))
      .map(([code]) => code);
  const statuses = [
    400,
    401,
    ...('write' === op.scope ? [403] : [403]),
    404,
    ...('write' === op.scope || 'preview_expense' === op.name ? [409, 422] : []),
    429,
    500,
  ];
  return Object.fromEntries(
    [...new Set(statuses)].map((status) => [
      String(status),
      {
        description: `Error: ${codes([status])
          .map((code) => `\`${code}\``)
          .join(', ')}`,
        content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } },
        ...(429 === status
          ? {
              headers: {
                'Retry-After': { description: 'Seconds to wait', schema: { type: 'integer' } },
              },
            }
          : {}),
      },
    ]),
  );
};

const operationObject = (op: Operation) => {
  const inputSchema = toJsonSchema(op.input, 'input');
  const properties = (inputSchema.properties ?? {}) as Record<string, JsonSchema>;
  const required = new Set((inputSchema.required ?? []) as string[]);
  const inPath = pathParams(op);
  const usesBody = 'POST' === op.rest.method || 'PATCH' === op.rest.method;

  const parameters = [
    ...inPath.map((name) => ({ name, in: 'path', required: true, schema: properties[name] })),
    ...(usesBody
      ? []
      : Object.entries(properties)
          .filter(([name]) => !inPath.includes(name))
          .map(([name, schema]) => ({
            name,
            in: 'query',
            required: required.has(name),
            description: schema.description,
            schema,
          }))),
    ...('write' === op.scope
      ? [
          {
            name: 'Idempotency-Key',
            in: 'header',
            required: false,
            description:
              'Any unique string (e.g. a UUID). Reuse it to retry this exact request safely: it is done once and the first result is returned again.',
            schema: { type: 'string', maxLength: 255 },
          },
        ]
      : []),
  ];

  const bodyProperties = Object.fromEntries(
    Object.entries(properties).filter(([name]) => !inPath.includes(name)),
  );
  const body = usesBody
    ? {
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                ...inputSchema,
                properties: bodyProperties,
                required: [...required].filter((name) => !inPath.includes(name)),
              },
            },
          },
        },
      }
    : {};

  const created = CREATED.includes(op.name);
  return {
    operationId: op.name,
    summary: op.title,
    description: op.description,
    tags: ['write' === op.scope ? 'Write' : 'Read'],
    'x-required-scope': 'write' === op.scope ? 'splitpro.write' : 'splitpro.read',
    parameters,
    ...body,
    responses: {
      [created ? '201' : '200']: {
        description: 'Success',
        content: { 'application/json': { schema: toJsonSchema(op.output, 'output') } },
        ...('write' === op.scope
          ? {
              headers: {
                'Idempotent-Replayed': {
                  description:
                    'true when this is the stored result of an earlier request with the same Idempotency-Key',
                  schema: { type: 'string' },
                },
              },
            }
          : {}),
      },
      ...errorResponses(op),
    },
  };
};

export const buildOpenApiDocument = () => {
  const paths: Record<string, Record<string, unknown>> = {};
  OPERATIONS.forEach((op) => {
    paths[op.rest.path] = {
      ...paths[op.rest.path],
      [op.rest.method.toLowerCase()]: operationObject(op),
    };
  });
  return {
    openapi: '3.1.0',
    jsonSchemaDialect: 'https://json-schema.org/draft/2020-12/schema',
    info: { title: 'SplitPro API', version: '1.0.0', description: DESCRIPTION },
    servers: [{ url: getRestBaseUrl() }],
    security: [{ bearerAuth: [] }],
    tags: [
      { name: 'Read', description: 'Works with read-only and read and write keys' },
      { name: 'Write', description: 'Needs a read and write key' },
    ],
    paths,
    components: {
      securitySchemes: {
        bearerAuth: {
          type: 'http',
          scheme: 'bearer',
          description: 'An API key from Account > API & AI, e.g. `sp_…`',
        },
      },
      schemas: {
        Error: {
          ...toJsonSchema(apiErrorSchema, 'output'),
          'x-error-codes': Object.fromEntries(
            Object.entries(API_ERROR_CODES).map(([code, info]) => [
              code,
              { status: info.status, retryable: info.retryable, description: info.summary },
            ]),
          ),
        },
      },
    },
  };
};
