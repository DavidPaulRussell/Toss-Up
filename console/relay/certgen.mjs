// Dependency-free self-signed ECDSA P-256 certificate (X.509 v3, SHA-256), so the relay needs no openssl on Windows.
// Validity defaults to 13 days: Chrome only accepts WebTransport serverCertificateHashes for certs valid <= 14 days.
import { generateKeyPairSync, sign, createHash, X509Certificate } from 'node:crypto';
const len = (n) => n < 128 ? [n] : n < 256 ? [0x81, n] : [0x82, n >> 8, n & 255];
const tlv = (tag, body) => Buffer.concat([Buffer.from([tag, ...len(body.length)]), body]);
const seq = (...a) => tlv(0x30, Buffer.concat(a)), set = (...a) => tlv(0x31, Buffer.concat(a));
const oid = (s) => { const p = s.split('.').map(Number), o = [40 * p[0] + p[1]]; for (const v of p.slice(2)) { const b = [v & 127]; let x = v >>> 7; while (x) { b.unshift((x & 127) | 128); x >>>= 7; } o.push(...b); } return tlv(6, Buffer.from(o)); };
const int = (buf) => tlv(2, buf[0] & 128 ? Buffer.concat([Buffer.from([0]), buf]) : buf);
const utc = (d) => tlv(0x17, Buffer.from(d.toISOString().replace(/[-:T]/g, '').slice(2, 14) + 'Z'));
const name = (cn) => seq(set(seq(oid('2.5.4.3'), tlv(0x0c, Buffer.from(cn)))));
export function makeCert({ cn = 'tossup-relay', ips = ['127.0.0.1'], dns = ['localhost'], days = 13 } = {}) {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const now = new Date(Date.now() - 60000), end = new Date(now.getTime() + days * 86400000), alg = seq(oid('1.2.840.10045.4.3.2'));
  const ipb = (ip) => ip.includes(':') ? Buffer.from(ip.split(':').flatMap((h) => { const v = parseInt(h || '0', 16); return [v >> 8, v & 255]; })) : Buffer.from(ip.split('.').map(Number));
  const san = seq(...ips.map((ip) => tlv(0x87, ipb(ip))), ...dns.map((d) => tlv(0x82, Buffer.from(d))));
  const ext = tlv(0xa3, seq(seq(oid('2.5.29.17'), tlv(4, san))));
  const serial = createHash('sha256').update(String(Date.now()) + Math.random()).digest().subarray(0, 16); serial[0] &= 0x7f;
  const tbs = seq(tlv(0xa0, int(Buffer.from([2]))), int(serial), alg, name(cn), seq(utc(now), utc(end)), name(cn), publicKey.export({ type: 'spki', format: 'der' }), ext);
  const sig = sign('sha256', tbs, { key: privateKey, dsaEncoding: 'der' });
  const der = seq(tbs, alg, tlv(3, Buffer.concat([Buffer.from([0]), sig])));
  const pem = '-----BEGIN CERTIFICATE-----\n' + der.toString('base64').match(/.{1,64}/g).join('\n') + '\n-----END CERTIFICATE-----\n';
  const x = new X509Certificate(der); if (!x.verify(publicKey)) throw new Error('self-check failed');
  return { cert: pem, key: privateKey.export({ type: 'pkcs8', format: 'pem' }), der, sha256: createHash('sha256').update(der).digest('hex'), spki: createHash('sha256').update(publicKey.export({ type: 'spki', format: 'der' })).digest('base64'), notAfter: x.validTo };
}
