import { lookup as dnsLookup } from 'dns';
import { type RequestOptions, request } from 'https';
import { BlockList, isIP } from 'net';

/**
 * Fetching a client ID metadata document from a URL anyone can choose, without letting it reach
 * our own network (SSRF): https only, no IP literals, every resolved address must be public and is
 * checked when the connection is made (so DNS rebinding can't swap it), no redirects, a small
 * size limit and a short timeout.
 */

const blocked = new BlockList();
[
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
].forEach(([address, prefix]) => blocked.addSubnet(address as string, prefix as number, 'ipv4'));
[
  ['::', 128],
  ['::1', 128],
  ['64:ff9b::', 96],
  ['100::', 64],
  ['2001:db8::', 32],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
].forEach(([address, prefix]) => blocked.addSubnet(address as string, prefix as number, 'ipv6'));

/** Whether an address is on the public internet (not private, loopback, link-local, …). */
export const isPublicAddress = (address: string): boolean => {
  const family = isIP(address);
  if (0 === family) {
    return false;
  }
  // IPv4-mapped IPv6 (::ffff:10.0.0.1, ::ffff:a00:1) is the IPv4 address inside
  const mapped = /^::ffff:(.+)$/i.exec(address)?.[1];
  if (6 === family && mapped) {
    if (4 === isIP(mapped)) {
      return isPublicAddress(mapped);
    }
    const [high, low] = mapped.split(':').map((part) => parseInt(part, 16));
    if (undefined === high || undefined === low || Number.isNaN(high) || Number.isNaN(low)) {
      return false;
    }
    return isPublicAddress([high >> 8, high & 255, low >> 8, low & 255].join('.'));
  }
  return !blocked.check(address, 4 === family ? 'ipv4' : 'ipv6');
};

export class UnsafeUrlError extends Error {}

export type FetchedDocument = { status: number; body: string; cacheControl: string | null };

type Limits = { deadlineMs?: number; maxBytes?: number };

/**
 * One GET with a hard deadline over the whole exchange (DNS, connect, headers and body, so a
 * server dripping bytes can't hold it open) and a size cap. Settles exactly once.
 */
export const getWithLimits = (
  url: URL,
  send: typeof request,
  options: RequestOptions,
  { deadlineMs = 5_000, maxBytes = 16 * 1024 }: Limits = {},
) =>
  new Promise<FetchedDocument>((resolve, reject) => {
    let settled = false;
    const finish = (error: Error | null, document?: FetchedDocument) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(deadline);
      if (error) {
        req.destroy();
        reject(error);
      } else {
        resolve(document!);
      }
    };
    const req = send(url, { ...options, method: 'GET', timeout: deadlineMs }, (res) => {
      const chunks: Buffer[] = [];
      let size = 0;
      res.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > maxBytes) {
          finish(new UnsafeUrlError('The document is too large'));
          return;
        }
        chunks.push(chunk);
      });
      res.on('end', () =>
        finish(null, {
          status: res.statusCode ?? 0,
          body: Buffer.concat(chunks).toString('utf8'),
          cacheControl: res.headers['cache-control'] ?? null,
        }),
      );
      res.on('error', (error) => finish(error));
      res.on('aborted', () => finish(new UnsafeUrlError('The connection was closed')));
    });
    // The total budget, from the DNS lookup to the last byte
    const deadline = setTimeout(() => finish(new UnsafeUrlError('Timed out')), deadlineMs);
    req.on('timeout', () => finish(new UnsafeUrlError('Timed out')));
    req.on('error', (error) => finish(error));
    req.end();
  });

/** Resolves a host, refusing it unless every address it has is public. */
export const publicLookup: RequestOptions['lookup'] = (hostname, options, callback) => {
  dnsLookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) {
      callback(error, '', 4);
      return;
    }
    const list = addresses as unknown as { address: string; family: number }[];
    const unsafe = list.find((entry) => !isPublicAddress(entry.address));
    if (undefined !== unsafe || 0 === list.length) {
      callback(new UnsafeUrlError('The host resolves to a non-public address'), '', 4);
      return;
    }
    if ((options as { all?: boolean }).all) {
      (callback as unknown as (e: null, a: typeof list) => void)(null, list);
    } else {
      callback(null, list[0]!.address, list[0]!.family);
    }
  });
};

export const fetchPublicJson = async (rawUrl: string, limits: Limits = {}) => {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new UnsafeUrlError('Not a URL');
  }
  if (
    'https:' !== url.protocol ||
    isIP(url.hostname.replace(/^\[|\]$/g, '')) ||
    url.username ||
    url.password
  ) {
    throw new UnsafeUrlError('Only https URLs with a host name are fetched');
  }
  return getWithLimits(
    url,
    request,
    {
      headers: { accept: 'application/json', 'user-agent': 'SplitPro-OAuth/1.0' },
      lookup: publicLookup,
    },
    limits,
  );
};
