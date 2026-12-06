/**
 * Read-only balance reconciliation for the hosted app: recomputes every Balance and GroupBalance
 * row from the expenses and reports any difference. Run it before and after a deploy that touches
 * money and compare the two reports. See balanceReconcile.ts for what "expected" means.
 *
 *   DATABASE_URL=… pnpm reconcile:balances [--out <dir>] [--limit 1000] [--work-mem 32MB]
 *                                          [--statement-timeout-ms 30000] [--show 20]
 *
 * Safe on production: one READ ONLY, REPEATABLE READ transaction (it cannot write, and sees one
 * consistent snapshot), one connection, a statement timeout, a 1s lock timeout, the aggregation
 * done by Postgres. The same check runs in the app as GET /api/admin/reconcile. It prints and writes counts, ids and cent amounts only,
 * never names or emails. Exits 0 when everything reconciles, 1 when something doesn't.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PrismaClient } from '@prisma/client';

import { type ReconcileReport, reconcileBalances } from './balanceReconcile';

const parseArgs = (argv: string[]) => {
  const options = {
    out: null as string | null,
    limit: 1_000,
    workMem: null as string | null,
    statementTimeoutMs: 30_000,
    show: 20,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const value = argv[i + 1];
    if (!arg?.startsWith('--') || undefined === value || value.startsWith('--')) {
      throw new Error(`Unexpected argument ${arg ?? ''}`);
    }
    i += 1;
    if ('--out' === arg) {
      options.out = value;
      continue;
    }
    if ('--work-mem' === arg) {
      options.workMem = value;
      continue;
    }
    const n = Number(value);
    if (!Number.isInteger(n) || 0 > n) {
      throw new Error(`${arg} needs a whole number`);
    }
    if ('--limit' === arg) {
      options.limit = n;
    } else if ('--statement-timeout-ms' === arg && 0 < n) {
      options.statementTimeoutMs = n;
    } else if ('--show' === arg) {
      options.show = n;
    } else {
      throw new Error(`Unknown option ${arg}`);
    }
  }
  return options;
};

/** The database URL with a single connection, and where it points without credentials. */
const getDatabase = () => {
  const raw = process.env.DATABASE_URL;
  if (!raw) {
    throw new Error('DATABASE_URL is not set');
  }
  const url = new URL(raw);
  url.searchParams.set('connection_limit', '1');
  return {
    url: url.toString(),
    label: `${url.hostname}:${url.port || '5432'}${url.pathname}`,
  };
};

const toCsv = (rows: Record<string, string | number | boolean | null>[]) => {
  const [first] = rows;
  if (!first) {
    return '';
  }
  const headers = Object.keys(first);
  return (
    [
      headers.join(','),
      ...rows.map((row) => headers.map((h) => String(row[h] ?? '')).join(',')),
    ].join('\n') + '\n'
  );
};

const isClean = (report: ReconcileReport) =>
  0 ===
  report.counts.balanceMismatches +
    report.counts.groupBalanceMismatches +
    report.counts.unmirroredBalanceRows +
    report.counts.unmirroredGroupBalanceRows +
    report.counts.invalidMultiPayerExpenses +
    report.counts.allocationsOfDeletedPayments +
    report.counts.expensesNotAddingUpToZero +
    report.counts.deletedAtDeletedByDisagree;

const main = async () => {
  const options = parseArgs(process.argv.slice(2));
  const database = getDatabase();
  const db = new PrismaClient({ datasources: { db: { url: database.url } } });
  const started = Date.now();

  console.info(`Reconciling balances on ${database.label} (read only)`);
  try {
    const report = await reconcileBalances(db, {
      limit: options.limit,
      workMem: options.workMem ?? undefined,
      statementTimeoutMs: options.statementTimeoutMs,
      onProgress: (message) => process.stderr.write(`  ${message}\n`),
    });
    const seconds = ((Date.now() - started) / 1000).toFixed(1);

    console.info(`\nSnapshot at ${report.snapshotAt}, read in ${seconds}s`);
    console.table(report.counts);
    if (!report.payerChecks) {
      console.info('No ExpenseParticipant.paid column yet: multi-payer checks skipped.');
    }
    if (report.mismatches.length) {
      console.info(
        `First ${Math.min(options.show, report.mismatches.length)} of ${
          report.counts.balanceMismatches +
          report.counts.balanceMismatchesImportedFromSplitwise +
          report.counts.groupBalanceMismatches
        } mismatches (cents):`,
      );
      console.table(
        report.mismatches
          .slice(0, options.show)
          .map((m) => ({ ...m, diff: m.stored - m.expected })),
      );
    }
    if (report.invalidMultiPayerExpenses.length) {
      console.table(report.invalidMultiPayerExpenses.slice(0, options.show));
    }

    if (options.out) {
      mkdirSync(options.out, { recursive: true });
      writeFileSync(join(options.out, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
      writeFileSync(
        join(options.out, 'mismatches.csv'),
        toCsv(report.mismatches.map((m) => ({ ...m, diff: m.stored - m.expected }))),
      );
      console.info(
        `Wrote ${join(options.out, 'report.json')} and mismatches.csv` +
          (null === report.limit ? '' : ` (lists capped at ${report.limit} rows each)`),
      );
    }

    const clean = isClean(report);
    console.info(
      clean
        ? 'OK: every balance matches its expenses.'
        : 'MISMATCHES: see above. Compare with the report from before the deploy.',
    );
    process.exitCode = clean ? 0 : 1;
  } finally {
    await db.$disconnect();
  }
};

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 2;
});
