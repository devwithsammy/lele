import { describe, expect, it } from 'vitest';
import { classifyInterface, rankAddresses } from '../src/networking/interfaces.js';
import { hostFromHeader, isAllowedHostHeader, isLoopback, isPrivateAddress, normalizeIp } from '../src/security/addresses.js';
import { normalizePairingCode, pairingCode } from '../src/security/tokens.js';
import { isInside, nameCandidates, sanitizeFileName } from '../src/utils/filename.js';
import { contentDisposition, parseRange } from '../src/routes/files.js';

describe('sanitizeFileName', () => {
  it.each([
    ['../../etc/passwd', 'passwd'],
    ['..\\..\\Windows\\System32\\evil.dll', 'evil.dll'],
    ['C:\\Users\\x\\a.txt', 'a.txt'],
    ['photo.jpg', 'photo.jpg'],
    ['..', 'file'],
    ['.', 'file'],
    ['', 'file'],
    ['a<b>c:d"e|f?g*h.txt', 'a_b_c_d_e_f_g_h.txt'],
    ['trailing dots...', 'trailing dots'],
    ['trailing space.txt ', 'trailing space.txt'],
    ['CON', '_CON'],
    ['con.txt', '_con.txt'],
    ['LPT1.tar.gz', '_LPT1.tar.gz'],
    ['nul', '_nul'],
    ['tab\there\u0000.txt', 'tab_here_.txt'],
    ['IMG_0001.HEIC', 'IMG_0001.HEIC'],
    ['résumé 📷.pdf', 'résumé 📷.pdf'],
  ])('%j -> %j', (input, expected) => {
    expect(sanitizeFileName(input)).toBe(expected);
  });

  it('caps length in UTF-8 bytes and keeps the extension', () => {
    const out = sanitizeFileName('é'.repeat(300) + '.mp4');
    expect(Buffer.byteLength(out)).toBeLessThanOrEqual(180);
    expect(out.endsWith('.mp4')).toBe(true);
  });

  it('never produces separators', () => {
    for (const evil of ['a/b', 'a\\b', '/abs', '\\\\server\\share\\x', 'x/../../y']) {
      const out = sanitizeFileName(evil);
      expect(out).not.toMatch(/[/\\]/);
    }
  });
});

describe('collision names and containment', () => {
  it('generates numbered candidates', () => {
    const g = nameCandidates('clip.mov');
    expect([g.next().value, g.next().value, g.next().value]).toEqual(['clip.mov', 'clip (1).mov', 'clip (2).mov']);
  });
  it('checks containment', () => {
    expect(isInside('/d', '/d/a.txt')).toBe(true);
    expect(isInside('/d', '/d/../e/a.txt')).toBe(false);
    expect(isInside('/d', '/d')).toBe(false);
  });
});

describe('addresses', () => {
  it('classifies private and public addresses', () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.137.1', '169.254.1.1', '100.64.0.1', '::1', 'fe80::1', 'fd00::1', '::ffff:192.168.1.5']) {
      expect(isPrivateAddress(ip), ip).toBe(true);
    }
    for (const ip of ['8.8.8.8', '172.32.0.1', '1.1.1.1', '2001:4860::8888', '::ffff:8.8.8.8', '100.128.0.1']) {
      expect(isPrivateAddress(ip), ip).toBe(false);
    }
    expect(isLoopback('::ffff:127.0.0.1')).toBe(true);
    expect(normalizeIp('fe80::1%eth0')).toBe('fe80::1');
  });

  it('accepts only rebinding-safe Host headers', () => {
    expect(isAllowedHostHeader(hostFromHeader('localhost:8765'))).toBe(true);
    expect(isAllowedHostHeader(hostFromHeader('192.168.1.10:8765'))).toBe(true);
    expect(isAllowedHostHeader(hostFromHeader('[::1]:8765'))).toBe(true);
    expect(isAllowedHostHeader(hostFromHeader('desktop-abc.local:8765'))).toBe(true);
    expect(isAllowedHostHeader(hostFromHeader('evil.com'))).toBe(false);
    expect(isAllowedHostHeader(hostFromHeader('127.0.0.1.nip.io'))).toBe(false);
    expect(isAllowedHostHeader(hostFromHeader(undefined))).toBe(false);
  });
});

describe('interfaces', () => {
  it('ranks Wi-Fi above virtual adapters and recognises hotspots', () => {
    expect(classifyInterface('Local Area Connection* 10', '192.168.137.1')).toBe('hotspot');
    expect(classifyInterface('Ethernet 3', '172.20.10.2')).toBe('phone-hotspot');
    expect(classifyInterface('vEthernet (WSL)', '172.28.0.1')).toBe('virtual');
    expect(classifyInterface('Tailscale', '100.100.1.1')).toBe('vpn');
    const ranked = rankAddresses(
      {
        'vEthernet (WSL)': [{ address: '172.28.0.1', netmask: '255.255.240.0', family: 'IPv4', mac: '', internal: false, cidr: null }],
        'Wi-Fi': [{ address: '192.168.1.10', netmask: '255.255.255.0', family: 'IPv4', mac: '', internal: false, cidr: null }],
        'Loopback Pseudo-Interface 1': [{ address: '127.0.0.1', netmask: '255.0.0.0', family: 'IPv4', mac: '', internal: true, cidr: null }],
      },
      'http',
      8765,
    );
    expect(ranked.map((a) => a.address)).toEqual(['192.168.1.10', '172.28.0.1']);
    expect(ranked[0]!.url).toBe('http://192.168.1.10:8765');
  });
});

describe('pairing codes', () => {
  it('generates 8-character Crockford codes and normalises look-alikes', () => {
    const c = pairingCode();
    expect(c).toMatch(/^[0-9A-HJKMNP-TV-Z]{8}$/);
    expect(normalizePairingCode('ab1o-il2z')).toBe('AB10112Z');
  });
});

describe('downloads helpers', () => {
  it('parses ranges', () => {
    expect(parseRange(undefined, 100)).toBeNull();
    expect(parseRange('bytes=0-9', 100)).toEqual({ start: 0, end: 9 });
    expect(parseRange('bytes=90-', 100)).toEqual({ start: 90, end: 99 });
    expect(parseRange('bytes=-10', 100)).toEqual({ start: 90, end: 99 });
    expect(parseRange('bytes=100-', 100)).toBe('invalid');
    expect(parseRange('bytes=0-5,10-20', 100)).toBeNull();
  });
  it('builds a safe Content-Disposition', () => {
    expect(contentDisposition('a "b".mp4')).toBe(`attachment; filename="a _b_.mp4"; filename*=UTF-8''a%20%22b%22.mp4`);
    expect(contentDisposition('vidéo.mov')).toContain("filename*=UTF-8''vid%C3%A9o.mov");
  });
});
