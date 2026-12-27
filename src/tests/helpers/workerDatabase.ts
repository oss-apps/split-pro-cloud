// Gives each concurrent test file its own database, a copy of TEST_DATABASE_URL's, so they can't
// see each other's rows. Loaded with --import; see "Test" in .github/workflows/check.yaml.
const worker = process.env.NODE_TEST_WORKER_ID;

if (worker && process.env.TEST_DATABASE_URL) {
  const url = new URL(process.env.TEST_DATABASE_URL);
  url.pathname += `_${worker}`;
  process.env.TEST_DATABASE_URL = url.href;
  process.env.DATABASE_URL = url.href;
}
