import { createOpenAPI } from 'fumadocs-openapi/server';

// openapi.json is written from the app's operations by scripts/export-openapi.ts
export const openapi = createOpenAPI({
  input: ['./openapi.json'],
});
