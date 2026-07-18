import net from 'node:net';

/**
 * IP range validation for SSRF protection. Rejects loopback, private,
 * link-local, multicast, unspecified, CGNAT, documentation, benchmark,
 * reserved, and cloud-metadata destinations, for both IPv4 and IPv6
 * (including IPv4-mapped/NAT64 embeddings).
 */

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let out = 0;
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return null;
    const n = Number(p);
    if (n > 255) return null;
    out = out * 256 + n;
  }
  return out >>> 0;
}

interface Cidr4 {
  base: number;
  mask: number;
}

function cidr4(spec: string): Cidr4 {
  const [ip, bitsStr] = spec.split('/');
  const bits = Number(bitsStr);
  const base = ipv4ToInt(ip ?? '');
  if (base === null || Number.isNaN(bits)) throw new Error(`bad cidr ${spec}`);
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
  return { base: (base & mask) >>> 0, mask };
}

const BLOCKED_V4: Cidr4[] = [
  '0.0.0.0/8', // "this network" / unspecified
  '10.0.0.0/8', // private
  '100.64.0.0/10', // CGNAT
  '127.0.0.0/8', // loopback
  '169.254.0.0/16', // link-local (incl. 169.254.169.254 metadata)
  '172.16.0.0/12', // private
  '192.0.0.0/24', // IETF protocol assignments
  '192.0.2.0/24', // documentation
  '192.88.99.0/24', // 6to4 relay
  '192.168.0.0/16', // private
  '198.18.0.0/15', // benchmarking
  '198.51.100.0/24', // documentation
  '203.0.113.0/24', // documentation
  '224.0.0.0/4', // multicast
  '240.0.0.0/4', // reserved + broadcast
].map(cidr4);

export function isBlockedIpv4(ip: string): boolean {
  const n = ipv4ToInt(ip);
  if (n === null) return true; // unparseable → treat as blocked
  return BLOCKED_V4.some(({ base, mask }) => ((n & mask) >>> 0) === base);
}

/** Expand an IPv6 address into 8 hextets (numbers). Returns null if invalid. */
function parseIpv6(ip: string): number[] | null {
  let addr = ip;
  // Strip zone index (fe80::1%eth0)
  const zone = addr.indexOf('%');
  if (zone !== -1) addr = addr.slice(0, zone);

  // Embedded IPv4 tail (::ffff:127.0.0.1)
  let v4Tail: number[] | null = null;
  const lastColon = addr.lastIndexOf(':');
  const tail = addr.slice(lastColon + 1);
  if (tail.includes('.')) {
    const v4 = ipv4ToInt(tail);
    if (v4 === null) return null;
    v4Tail = [(v4 >>> 16) & 0xffff, v4 & 0xffff];
    addr = addr.slice(0, lastColon + 1);
    addr += `${v4Tail[0]!.toString(16)}:${v4Tail[1]!.toString(16)}`;
  }

  const doubleColon = addr.indexOf('::');
  let head: string[] = [];
  let rest: string[] = [];
  if (doubleColon !== -1) {
    head = addr.slice(0, doubleColon).split(':').filter(Boolean);
    rest = addr.slice(doubleColon + 2).split(':').filter(Boolean);
  } else {
    head = addr.split(':').filter(Boolean);
  }
  const missing = 8 - head.length - rest.length;
  if (missing < 0 || (doubleColon === -1 && head.length !== 8)) return null;
  const hextets = [...head, ...Array(doubleColon !== -1 ? missing : 0).fill('0'), ...rest];
  if (hextets.length !== 8) return null;
  const out: number[] = [];
  for (const h of hextets) {
    if (!/^[0-9a-fA-F]{1,4}$/.test(h)) return null;
    out.push(parseInt(h, 16));
  }
  return out;
}

export function isBlockedIpv6(ip: string): boolean {
  const h = parseIpv6(ip);
  if (!h) return true;
  const [h0, h1, h2, h3, h4, h5, h6, h7] = h as [number, number, number, number, number, number, number, number];

  const isZero = h.every((x) => x === 0);
  if (isZero) return true; // ::
  if (h0 === 0 && h1 === 0 && h2 === 0 && h3 === 0 && h4 === 0 && h5 === 0 && h6 === 0 && h7 === 1) return true; // ::1

  // IPv4-mapped ::ffff:a.b.c.d and IPv4-compatible ::a.b.c.d
  if (h0 === 0 && h1 === 0 && h2 === 0 && h3 === 0 && h4 === 0 && (h5 === 0xffff || h5 === 0)) {
    const v4 = `${h6 >> 8}.${h6 & 0xff}.${h7 >> 8}.${h7 & 0xff}`;
    return isBlockedIpv4(v4);
  }
  // NAT64 64:ff9b::/96
  if (h0 === 0x64 && h1 === 0xff9b && h2 === 0 && h3 === 0 && h4 === 0 && h5 === 0) {
    const v4 = `${h6 >> 8}.${h6 & 0xff}.${h7 >> 8}.${h7 & 0xff}`;
    return isBlockedIpv4(v4);
  }

  if ((h0 & 0xfe00) === 0xfc00) return true; // fc00::/7 ULA
  if ((h0 & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((h0 & 0xff00) === 0xff00) return true; // ff00::/8 multicast
  if (h0 === 0x2001 && h1 === 0x0db8) return true; // documentation
  if (h0 === 0x0100 && h1 === 0 && h2 === 0 && h3 === 0) return true; // 100::/64 discard

  return false;
}

/** True when the given literal IP (v4 or v6) must not be fetched. */
export function isBlockedIp(ip: string): boolean {
  const family = net.isIP(ip);
  if (family === 4) return isBlockedIpv4(ip);
  if (family === 6) return isBlockedIpv6(ip);
  return true;
}
