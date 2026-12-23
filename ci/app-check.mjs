// Checks the real app in a simulator: it adds a password-protected certificate, then connects through mTLS.
//   node ci/app-check.mjs prepare <folder>        before building; sets the test values App.tsx reads
//   node ci/app-check.mjs run <folder> <device>   after installing
import { execFileSync, spawn } from 'node:child_process';
import { appendFileSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { startMock } from '../mock/server.mjs';
import { makeCertificates } from './certificates.mjs';

const [command, folder, device] = process.argv.slice(2);
const at = (name) => `${folder}/${name}`;
const port = 8443;

if (command === 'prepare') {
  mkdirSync(folder, { recursive: true });
  makeCertificates(folder, 'secret', { includeAuthority: false });
  appendFileSync(process.env.GITHUB_ENV, `EXPO_PUBLIC_TEST_P12=${readFileSync(at('original.p12')).toString('base64')}\nEXPO_PUBLIC_TEST_ORIGIN=https://localhost:${port}\n`);
} else {
  const started = Date.now();
  execFileSync('xcrun', ['simctl', 'keychain', device, 'add-root-cert', at('ca.pem')]);
  const mock = await startMock({
    host: undefined, port, alwaysSignedIn: true,
    tls: { key: readFileSync(at('server.key')), cert: readFileSync(at('server.pem')), ca: readFileSync(at('ca.pem')), requestCert: true, rejectUnauthorized: true },
  });
  const app = spawn('xcrun', ['simctl', 'launch', '--console-pty', device, 'com.lanadelslayo.nanokvmremote'], { stdio: ['ignore', 'inherit', 'inherit'] });
  let exited = false;
  app.on('exit', () => (exited = true));
  let passed = false;
  for (let i = 0; i < 60 && !passed && !exited; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    passed = mock.state.acks > 60 && mock.state.inputSockets > 0;
  }
  console.log(`${passed ? 'PASS' : 'FAIL'}: app ${exited ? 'stopped' : 'running'}, frames ${mock.state.acks}, input sockets ${mock.state.inputSockets}`);
  if (!passed) {
    await new Promise((r) => setTimeout(r, 8000));
    const reports = `${homedir()}/Library/Logs/DiagnosticReports`;
    for (const name of readdirSync(reports).filter((n) => n.endsWith('.ips') && statSync(`${reports}/${n}`).mtimeMs > started)) {
      const report = JSON.parse(readFileSync(`${reports}/${name}`, 'utf8').split('\n').slice(1).join('\n'));
      const thread = report.threads?.find((t) => t.triggered);
      console.log('CRASH', name, JSON.stringify(report.exception), JSON.stringify(report.asi ?? {}), JSON.stringify(report.termination ?? {}));
      for (const frame of (report.lastExceptionBacktrace ?? thread?.frames ?? []).slice(0, 30)) console.log('CRASH  ', report.usedImages[frame.imageIndex]?.name, frame.symbol, frame.sourceFile ?? '', frame.sourceLine ?? '');
    }
  }
  app.kill();
  mock.close();
  process.exit(passed ? 0 : 1);
}
