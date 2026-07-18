import { describe, expect, it } from 'vitest';
import { isBlockedIp, isBlockedIpv4, isBlockedIpv6 } from '../src/lib/ip-guard';

describe('isBlockedIpv4', () => {
  const blocked = [
    '127.0.0.1',
    '127.255.255.254',
    '10.0.0.1',
    '10.255.255.255',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '169.254.169.254', // cloud metadata
    '169.254.0.1',
    '100.64.0.1', // CGNAT
    '100.127.255.255',
    '0.0.0.0',
    '0.1.2.3',
    '192.0.2.1', // documentation
    '198.51.100.7',
    '203.0.113.9',
    '198.18.0.1', // benchmarking
    '224.0.0.1', // multicast
    '239.255.255.255',
    '240.0.0.1', // reserved
    '255.255.255.255',
  ];
  for (const ip of blocked) {
    it(`blocks ${ip}`, () => expect(isBlockedIpv4(ip)).toBe(true));
  }

  const allowed = ['1.1.1.1', '8.8.8.8', '93.184.215.14', '172.15.255.255', '172.32.0.1', '100.128.0.1', '11.0.0.1'];
  for (const ip of allowed) {
    it(`allows ${ip}`, () => expect(isBlockedIpv4(ip)).toBe(false));
  }
});

describe('isBlockedIpv6', () => {
  const blocked = [
    '::1',
    '::',
    'fe80::1', // link-local
    'fc00::1', // ULA
    'fd12:3456:789a::1',
    'ff02::1', // multicast
    '2001:db8::1', // documentation
    '100::1', // discard
    '::ffff:127.0.0.1', // v4-mapped loopback
    '::ffff:10.0.0.1',
    '::ffff:192.168.1.1',
    '::ffff:169.254.169.254',
    '64:ff9b::7f00:1', // NAT64 loopback
    '::127.0.0.1', // v4-compatible loopback
  ];
  for (const ip of blocked) {
    it(`blocks ${ip}`, () => expect(isBlockedIpv6(ip)).toBe(true));
  }

  const allowed = ['2606:4700::6812:2007', '2a00:1450:4001:829::200e', '::ffff:8.8.8.8', '2620:fe::fe'];
  for (const ip of allowed) {
    it(`allows ${ip}`, () => expect(isBlockedIpv6(ip)).toBe(false));
  }
});

describe('isBlockedIp', () => {
  it('treats garbage as blocked', () => {
    expect(isBlockedIp('not-an-ip')).toBe(true);
    expect(isBlockedIp('')).toBe(true);
  });
});
