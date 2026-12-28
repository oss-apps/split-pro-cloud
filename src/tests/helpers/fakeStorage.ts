import { createServer } from 'node:http';
import { type AddressInfo } from 'node:net';

/**
 * A storage server in memory, for uploads to signed links and the app's own checks. It doesn't
 * check signatures. Start it before importing anything that reads the env.
 */
export const startFakeStorage = async () => {
  const files = new Map<string, { size: number; type?: string }>();
  let isDown = false;
  const server = createServer((req, res) => {
    const key = decodeURIComponent(new URL(req.url!, 'http://storage').pathname).slice(
      '/receipts/'.length,
    );
    let size = 0;
    req.on('data', (chunk: Buffer) => (size += chunk.length));
    req.on('end', () => {
      const file = files.get(key);
      if (isDown) {
        res.statusCode = 403;
      } else if ('PUT' === req.method) {
        files.set(key, { size, type: req.headers['content-type'] });
      } else if ('DELETE' === req.method) {
        files.delete(key);
        res.statusCode = 204;
      } else if (!file) {
        res.statusCode = 404;
      } else {
        res.setHeader('content-length', file.size);
        if (file.type) res.setHeader('content-type', file.type);
      }
      res.end();
    });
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
