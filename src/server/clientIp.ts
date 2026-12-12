import ipaddr from 'ipaddr.js';
import { type NextApiRequest } from 'next';
import { isIP } from 'node:net';

/**
 * splitpro.app sits behind Cloudflare, which sets cf-connecting-ip; fall back to the proxy chain.
 */
export const getClientIp = (req: NextApiRequest): string => {
  const ip = [req.headers['cf-connecting-ip'], req.headers['x-forwarded-for']]
    .map((header) => (Array.isArray(header) ? header[0] : header))
    .map((value) => value?.split(',')[0]?.trim())
    .find((value) => value);

  return ip ?? req.socket.remoteAddress ?? 'unknown';
};

export const getEmailClientIp = (req: NextApiRequest) => {
  const address = getClientIp(req);
  return address && isIP(address) ? ipaddr.process(address).toString() : 'unknown';
};

/** Group dual-stack clients by IPv4 /24 or IPv6 /64, including compressed IPv6 addresses. */
export const emailSubnet = (ip: string) => {
  if (!isIP(ip)) return 'unknown';
  const address = ipaddr.process(ip);
  return address
    .toByteArray()
    .slice(0, 'ipv4' === address.kind() ? 3 : 8)
    .join('.');
};
