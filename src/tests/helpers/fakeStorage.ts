import { createServer } from 'node:http';
import { type AddressInfo } from 'node:net';

/**
 * A storage server in memory, for uploads to signed links and the app's own checks. It doesn't
 * check signatures. Start it before importing anything that reads the env.
 */
export const startFakeStorage = async () => {
  const files = new Map<string, { size: number; type?: string; etag?: string }>();
  let writes = 0;
  let isDown = false;
  let onCopy: (() => Promise<void>) | undefined;
  const server = createServer((req, res) => {
    const key = decodeURIComponent(new URL(req.url!, 'http://storage').pathname).slice(
      '/receipts/'.length,
    );
    let size = 0;
    req.on('data', (chunk: Buffer) => (size += chunk.length));
    const respond = async () => {
      const copySource = req.headers['x-amz-copy-source'];
      if (copySource) {
        const run = onCopy;
        onCopy = undefined;
        await run?.();
      }
      const file = files.get(key);
      if (isDown) {
        res.statusCode = 403;
      } else if (copySource) {
        const source = files.get(decodeURIComponent(String(copySource)).slice('receipts/'.length));
        if (!source) {
          res.statusCode = 404;
        } else if (source.etag !== req.headers['x-amz-copy-source-if-match']) {
          res.statusCode = 412;
        } else {
          files.set(key, source);
          res.write('<CopyObjectResult></CopyObjectResult>');
        }
      } else if ('PUT' === req.method) {
        writes += 1;
        files.set(key, { size, type: req.headers['content-type'], etag: `"${writes}"` });
      } else if ('DELETE' === req.method) {
        files.delete(key);
        res.statusCode = 204;
      } else if (!file) {
        res.statusCode = 404;
      } else {
        res.setHeader('content-length', file.size);
        if (file.etag) res.setHeader('etag', file.etag);
        if (file.type) res.setHeader('content-type', file.type);
      }
      res.end();
    };
    req.on('end', () => void respond());
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  Object.assign(process.env, {
    R2_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    R2_BUCKET: 'receipts',
    R2_ACCESS_KEY: 'test',
    R2_SECRET_KEY: 'test',
  });
  return {
    files,
    setDown: (down: boolean) => (isDown = down),
    /** Runs once, right before the next copy. */
    beforeCopy: (run: () => Promise<void>) => (onCopy = run),
    put: async (url: string, size: number, type?: string) => {
      await fetch(url, {
        method: 'PUT',
        body: new Uint8Array(size),
        headers: type ? { 'content-type': type } : {},
      });
    },
    stop: () => {
      server.closeAllConnections();
      server.close();
    },
  };
};
