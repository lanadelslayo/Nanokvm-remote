import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { rewrapCertificate, WRAP_PASSWORD } from '../src/certificate.ts';

const dir = mkdtempSync(join(tmpdir(), 'cert-'));
const at = (name: string) => join(dir, name);
const openssl = (...args: string[]) => execFileSync('openssl', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
openssl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-subj', '/CN=ca', '-keyout', at('ca.key'), '-out', at('ca.pem'));

for (const [kind, newkey] of [['RSA', ['rsa:2048']], ['EC', ['ec', '-pkeyopt', 'ec_paramgen_curve:P-256']]] as const) {
  openssl('req', '-newkey', ...newkey, '-nodes', '-subj', `/CN=client ${kind}`, '-keyout', at('k.pem'), '-out', at('k.csr'));
  openssl('x509', '-req', '-in', at('k.csr'), '-CA', at('ca.pem'), '-CAkey', at('ca.key'), '-CAcreateserial', '-out', at('c.pem'));
  const wanted = openssl('pkey', '-in', at('k.pem'), '-outform', 'PEM');
  for (const [format, options, password] of [
    ['modern, no password', [], ''],
    ['legacy, no password', ['-legacy'], ''],
    ['unencrypted', ['-keypbe', 'NONE', '-certpbe', 'NONE'], ''],
    ['no integrity check', ['-nomac'], ''],
    ['modern, with password', [], 'secret'],
  ] as const) {
    // The authority comes first in some files, so the leaf must be matched to the key.
    openssl('pkcs12', '-export', ...options, '-inkey', at('k.pem'), '-in', at('c.pem'), '-certfile', at('ca.pem'), '-passout', `pass:${password}`, '-out', at('in.p12'));
    const file = readFileSync(at('in.p12')).toString('base64');
    test(`${kind}: ${format}`, () => {
      writeFileSync(at('out.p12'), Buffer.from(rewrapCertificate(file, password), 'base64'));
      const read = (...args: string[]) => openssl('pkcs12', '-legacy', '-in', at('out.p12'), '-passin', `pass:${WRAP_PASSWORD}`, '-nodes', ...args);
      assert.ok(read('-nocerts').includes(wanted.trim()), 'same private key');
      assert.match(read('-nokeys', '-clcerts'), new RegExp(`subject=.*client ${kind}`));
      assert.match(read('-nokeys', '-cacerts'), /subject=.*ca/);
      if (password) {
        assert.throws(() => rewrapCertificate(file, ''), /has a password/);
        assert.throws(() => rewrapCertificate(file, 'nope'), /does not open/);
      }
    });
  }
}

test('rejects other files', () => {
  assert.throws(() => rewrapCertificate(Buffer.from('hello').toString('base64'), ''), /not a \.p12/);
});
