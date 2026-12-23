// Throwaway certificates: one authority signs both the server and the client.
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

/** Writes ca, server and client files to `folder`, with the client's in original.p12. Real .p12 files may or may not include the authority. */
export function makeCertificates(folder, password, { includeAuthority }) {
  const at = (name) => `${folder}/${name}`;
  const openssl = (...args) => execFileSync('openssl', args, { stdio: ['ignore', 'pipe', 'inherit'] });
  openssl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '30', '-subj', '/CN=Check CA', '-addext', 'basicConstraints=critical,CA:TRUE', '-keyout', at('ca.key'), '-out', at('ca.pem'));
  for (const [name, extensions] of [
    ['server', 'subjectAltName=DNS:localhost\nextendedKeyUsage=serverAuth\n'],
    ['client', 'extendedKeyUsage=clientAuth\n'],
  ]) {
    writeFileSync(at(`${name}.ext`), extensions);
    openssl('req', '-newkey', 'rsa:2048', '-nodes', '-subj', `/CN=${name}`, '-keyout', at(`${name}.key`), '-out', at(`${name}.csr`));
    openssl('x509', '-req', '-days', '30', '-in', at(`${name}.csr`), '-CA', at('ca.pem'), '-CAkey', at('ca.key'), '-CAcreateserial', '-extfile', at(`${name}.ext`), '-out', at(`${name}.pem`));
  }
  openssl('pkcs12', '-export', '-inkey', at('client.key'), '-in', at('client.pem'), ...(includeAuthority ? ['-certfile', at('ca.pem')] : []), '-passout', `pass:${password}`, '-out', at('original.p12'));
}
