// Runs the console in iOS WebKit against a mock NanoKVM that demands a client certificate.
// Usage: node ci/webkit-check.mjs <booted simulator id> <output folder>
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { startMock } from '../mock/server.mjs';
import { rewrapCertificate } from '../src/certificate.ts';

const [device, out] = [process.argv[2], resolve(process.argv[3])];
const app = `${out}/WebKitCheck.app`;
mkdirSync(app, { recursive: true });
const run = (command, ...args) => execFileSync(command, args, { stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8' }).trim();
const openssl = (...args) => run('openssl', ...args);
const at = (name) => `${out}/${name}`;

// Throwaway certificates: one authority signs both the server and the client.
openssl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '30', '-subj', '/CN=Check CA', '-addext', 'basicConstraints=critical,CA:TRUE', '-keyout', at('ca.key'), '-out', at('ca.pem'));
for (const [name, extensions] of [
  ['server', 'subjectAltName=DNS:localhost\nextendedKeyUsage=serverAuth\n'],
  ['client', 'extendedKeyUsage=clientAuth\n'],
]) {
  writeFileSync(at(`${name}.ext`), extensions);
  openssl('req', '-newkey', 'rsa:2048', '-nodes', '-subj', `/CN=${name}`, '-keyout', at(`${name}.key`), '-out', at(`${name}.csr`));
  openssl('x509', '-req', '-days', '30', '-in', at(`${name}.csr`), '-CA', at('ca.pem'), '-CAkey', at('ca.key'), '-CAcreateserial', '-extfile', at(`${name}.ext`), '-out', at(`${name}.pem`));
}
// No password, which iOS cannot import until the app has rewritten the file.
openssl('pkcs12', '-export', '-inkey', at('client.key'), '-in', at('client.pem'), '-certfile', at('ca.pem'), '-passout', 'pass:', '-out', at('blank.p12'));
writeFileSync(at('client.p12'), Buffer.from(rewrapCertificate(readFileSync(at('blank.p12')).toString('base64'), ''), 'base64'));
run('xcrun', 'simctl', 'keychain', device, 'add-root-cert', at('ca.pem'));

const mock = await startMock({
  host: undefined,
  tls: { key: readFileSync(at('server.key')), cert: readFileSync(at('server.pem')), ca: readFileSync(at('ca.pem')), requestCert: true, rejectUnauthorized: true },
});

const source = readFileSync('src/generated/console.ts', 'utf8');
const script = JSON.parse(source.slice(source.indexOf('= "') + 2, source.lastIndexOf(';')));
writeFileSync(at('console.js'), `window.__NANOKVM_ORIGIN__ = ${JSON.stringify(mock.origin)};\n${script}`);

writeFileSync(`${app}/Info.plist`, `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>check.webkit</string><key>CFBundleExecutable</key><string>WebKitCheck</string>
<key>CFBundleName</key><string>WebKitCheck</string><key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleVersion</key><string>1</string><key>CFBundleShortVersionString</key><string>1</string>
<key>UILaunchScreen</key><dict/></dict></plist>`);
run('xcrun', '-sdk', 'iphonesimulator', 'swiftc', '-parse-as-library', '-target', `${process.arch === 'arm64' ? 'arm64' : 'x86_64'}-apple-ios16.4-simulator`,
  'modules/client-cert/ios/ClientIdentity.swift', 'ci/WebKitCheck.swift', '-o', `${app}/WebKitCheck`);
run('codesign', '-s', '-', '--force', app);
run('xcrun', 'simctl', 'install', device, app);

const child = spawn('xcrun', ['simctl', 'launch', '--console-pty', '--terminate-running-process', device, 'check.webkit'], {
  env: { ...process.env, SIMCTL_CHILD_CHECK_P12: at('client.p12'), SIMCTL_CHILD_CHECK_BLANK_P12: at('blank.p12'), SIMCTL_CHILD_CHECK_SCRIPT: at('console.js'), SIMCTL_CHILD_CHECK_URL: `${mock.origin}/?check_login=1` },
  stdio: ['ignore', 'pipe', 'inherit'],
});
let refusedFirst = false;
child.stdout.on('data', (data) => {
  process.stdout.write(data);
  if (String(data).includes('CHECK adding the certificate')) refusedFirst = true;
});

let passed = false;
for (let i = 0; i < 60 && !passed; i++) {
  await new Promise((r) => setTimeout(r, 1000));
  // Frames are only acknowledged after decoding starts, and the input socket sends a release report on open.
  passed = refusedFirst && mock.state.acks > 60 && mock.state.videoMode === 1 && mock.state.inputSockets > 0;
}
run('xcrun', 'simctl', 'io', device, 'screenshot', at('webkit-check.png'));
console.log(`${passed ? 'PASS' : 'FAIL'}: frames acknowledged ${mock.state.acks}, input sockets ${mock.state.inputSockets}, video mode ${mock.state.videoMode}`);
child.kill();
mock.close();
process.exit(passed ? 0 : 1);
