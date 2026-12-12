import ipaddr from 'ipaddr.js';
import { type NextApiRequest } from 'next';
import { BlockList, isIP } from 'node:net';

import { env } from '~/env';

// https://www.cloudflare.com/ips-v4 and https://www.cloudflare.com/ips-v6
const cloudflare = new BlockList();
[
  '173.245.48.0/20',
  '103.21.244.0/22',
  '103.22.200.0/22',
  '103.31.4.0/22',
  '141.101.64.0/18',
  '108.162.192.0/18',
  '190.93.240.0/20',
  '188.114.96.0/20',
  '197.234.240.0/22',
  '198.41.128.0/17',
  '162.158.0.0/15',
  '104.16.0.0/13',
  '104.24.0.0/14',
  '172.64.0.0/13',
  '131.0.72.0/22',
  '2400:cb00::/32',
  '2606:4700::/32',
  '2803:f800::/32',
  '2405:b500::/32',
  '2405:8100::/32',
  '2a06:98c0::/29',
  '2c0f:f248::/32',
].forEach((cidr) => {
  const [address = '', prefix] = cidr.split('/');
  cloudflare.addSubnet(address, Number(prefix), address.includes(':') ? 'ipv6' : 'ipv4');
});

const singleIp = (value: string | string[] | undefined) => {
  if ('string' !== typeof value || !isIP(value) || value.includes('%')) return null;
  return ipaddr.process(value).toString();
};

export const clientIpDetails = (req: NextApiRequest) => {
  // Railway documents X-Real-IP, not an append guarantee for X-Forwarded-For:
  // https://docs.railway.com/networking/public-networking/specs-and-limits
  const edgePeer = env.RAILWAY_ENVIRONMENT_ID ? singleIp(req.headers['x-real-ip']) : null;
  const peer = edgePeer ?? singleIp(req.socket?.remoteAddress);
  const cfConnectingIp = singleIp(req.headers['cf-connecting-ip']);
  const trusted = peer && cloudflare.check(peer, peer.includes(':') ? 'ipv6' : 'ipv4');
  const ip = trusted && cfConnectingIp ? cfConnectingIp : peer ?? 'unknown';
  return { peer, cfConnectingIp, ip };
};

export const getClientIp = (req: NextApiRequest) => clientIpDetails(req).ip;

/** Group dual-stack clients by IPv4 /24 or IPv6 /64, including compressed IPv6 addresses. */
export const emailSubnet = (ip: string) => {
  if (!isIP(ip)) return 'unknown';
  const address = ipaddr.process(ip);
  return address
    .toByteArray()
    .slice(0, 'ipv4' === address.kind() ? 3 : 8)
    .join('.');
};
