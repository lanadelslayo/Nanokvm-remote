// A stand-in for a NanoKVM behind a sign-in proxy, following the protocol in github.com/sipeed/NanoKVM.
// Run directly to try the console: node mock/server.mjs, then open the printed address.
import { readFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { fileURLToPath } from 'node:url';
import AES from 'crypto-js/aes.js';
import Utf8 from 'crypto-js/enc-utf8.js';
import { WebSocketServer } from 'ws';

const here = (name) => fileURLToPath(new URL(name, import.meta.url));

// Splits an Annex B stream with access unit delimiters into frames.
function readFrames() {
  const data = readFileSync(here('video.h264'));
  const starts = [];
  for (let at = data.indexOf('0000000109', 0, 'hex'); at >= 0; at = data.indexOf('0000000109', at + 5, 'hex')) starts.push(at);
  return starts.map((start, i) => {
    const payload = data.subarray(start, starts[i + 1]);
    let key = false;
    for (let at = payload.indexOf('000001', 0, 'hex'); at >= 0; at = payload.indexOf('000001', at + 3, 'hex')) {
      if ((payload[at + 3] & 0x1f) === 5) key = true;
    }
    return { key, payload };
  });
}

const cookies = (request) => Object.fromEntries((request.headers.cookie || '').split('; ').filter(Boolean).map((c) => c.split('=')));

export async function startMock({ port = 0, host = '127.0.0.1', tls, proxyLogin = false, proxyError = false, alwaysSignedIn = false, permissions } = {}) {
  const frames = readFrames();
  const jpeg = readFileSync(here('frame.jpg'));
  const state = { input: [], calls: [], acks: 0, inputSockets: 0, videoMode: 1 };
  let secure = false;
  let signInUrl = '';

  const passedProxy = (request) => !proxyLogin || cookies(request).proxy_session === 'ok';
  const signedIn = (request) => alwaysSignedIn || cookies(request)['nano-kvm-token'] === 'token';
  const cookieFlags = () => `Path=/; HttpOnly${secure ? '; Secure' : ''}`;

  const handler = async (request, response) => {
    const url = new URL(request.url, 'http://x');
    const json = (status, body, headers = {}) => response.writeHead(status, { 'Content-Type': 'application/json', ...headers }).end(JSON.stringify(body));
    if (url.searchParams.get('proxy_token') === 'granted') {
      return response.writeHead(302, { Location: '/', 'Set-Cookie': `proxy_session=ok; ${cookieFlags()}` }).end();
    }
    if (!passedProxy(request)) return response.writeHead(302, { Location: signInUrl }).end();
    if (url.pathname === '/stock.js') {
      return response.writeHead(200, { 'Content-Type': 'text/javascript' }).end('window.stockScriptRan = true; document.getElementById("root").textContent = "Stock NanoKVM page";');
    }
    // Lets ci/webkit-check.mjs start signed in.
    if (url.searchParams.has('check_login')) {
      return response.writeHead(302, { Location: '/', 'Set-Cookie': `nano-kvm-token=token; ${cookieFlags()}` }).end();
    }
    if (!url.pathname.startsWith('/api/')) {
      return response.writeHead(200, { 'Content-Type': 'text/html' }).end('<!doctype html><html><head><title>NanoKVM</title><script type="module" src="/stock.js"></script></head><body><div id="root"></div></body></html>');
    }

    if (proxyError) return response.writeHead(403, { 'Content-Type': 'text/html' }).end('<title>Forbidden</title><style>p{}</style><p>Certificate not accepted</p>');

    let body = '';
    for await (const chunk of request) body += chunk;
    const data = body ? JSON.parse(body) : {};
    if (url.pathname === '/api/auth/login') {
      let password = '';
      try {
        password = AES.decrypt(decodeURIComponent(data.password), 'nanokvm-sipeed-2024').toString(Utf8);
      } catch {
        // Counts as a wrong password.
      }
      if (data.username !== 'admin' || password !== 'pässword') return json(200, { code: -2, msg: 'invalid username or password' });
      return json(200, { code: 0, msg: 'success', data: null }, { 'Set-Cookie': `nano-kvm-token=token; SameSite=Strict; ${cookieFlags()}` });
    }
    if (!signedIn(request)) return json(401, 'unauthorized');
    if (url.pathname === '/api/stream/mjpeg') {
      response.writeHead(200, { 'Content-Type': 'multipart/x-mixed-replace; boundary=frame' });
      const send = () => response.write(`--frame\r\nContent-Type: image/jpeg\r\nContent-Length: ${jpeg.length}\r\n\r\n`) && response.write(jpeg) && response.write('\r\n');
      const timer = setInterval(send, 200);
      response.on('close', () => clearInterval(timer));
      return send();
    }
    if (request.method === 'POST') state.calls.push({ path: url.pathname, ...data });
    if (url.pathname === '/api/vm/screen' && data.type === 'type') state.videoMode = data.value;
    if (url.pathname === '/api/auth/logout') return json(200, { code: 0, msg: 'success' }, { 'Set-Cookie': 'nano-kvm-token=; Path=/; Max-Age=0' });
    if (url.pathname === '/api/auth/account') return json(200, { code: 0, data: { username: 'admin', role: permissions ? 'user' : 'admin', permissions: permissions ?? [] } });
    if (url.pathname === '/api/vm/gpio' && request.method === 'GET') return json(200, { code: 0, data: { pwr: true, hdd: false } });
    return json(200, { code: 0, msg: 'success', data: null });
  };

  const server = tls ? https.createServer(tls, handler) : http.createServer(handler);
  secure = !!tls;
  const sockets = new WebSocketServer({ noServer: true });
  server.on('upgrade', (request, socket, head) => {
    const sameOrigin = new URL(request.headers.origin || 'http://none').host === request.headers.host;
    if (!passedProxy(request) || !signedIn(request) || !sameOrigin) return socket.end('HTTP/1.1 401 Unauthorized\r\n\r\n');
    sockets.handleUpgrade(request, socket, head, (ws) => (request.url.startsWith('/api/stream/h264/direct') ? video(ws) : input(ws)));
  });

  function input(ws) {
    state.inputSockets++;
    ws.send(JSON.stringify({ type: 'capture-status', data: JSON.stringify({ ok: true, result: 0, message: '', mode: 'direct', severity: '' }) }));
    ws.on('message', (message) => message[0] && state.input.push([...message]));
  }

  function video(ws) {
    let index = 0;
    let waiting = true;
    const inFlight = [];
    ws.on('message', (message) => {
      if (message[0] === 2) {
        state.acks++;
        const time = Number(message.readBigUInt64LE(1));
        while (inFlight.length && inFlight[0] <= time) inFlight.shift();
      } else if (message[0] === 3) {
        inFlight.length = 0;
        waiting = true;
      }
    });
    const timer = setInterval(() => {
      if (inFlight.length >= 8) return;
      const frame = frames[index++ % frames.length];
      if (waiting && !frame.key) return;
      waiting = false;
      const header = Buffer.alloc(9);
      const time = index * 33333;
      header[0] = frame.key ? 1 : 0;
      header.writeBigUInt64LE(BigInt(time), 1);
      inFlight.push(time);
      ws.send(Buffer.concat([header, frame.payload]));
    }, 33);
    ws.on('close', () => clearInterval(timer));
  }

  await new Promise((resolve) => server.listen(port, host, resolve));
  const origin = `${secure ? 'https' : 'http'}://localhost:${server.address().port}`;

  // The sign-in page lives on another origin, as Pangolin's does.
  let signIn;
  if (proxyLogin) {
    signIn = http.createServer((_, response) => response.writeHead(200, { 'Content-Type': 'text/html' }).end(`<h1>Proxy sign-in</h1><a id="in" href="${origin}/?proxy_token=granted">Sign in</a>`));
    await new Promise((resolve) => signIn.listen(0, host, resolve));
    signInUrl = `http://localhost:${signIn.address().port}/`;
  }
  return {
    origin,
    state,
    dropSockets: () => sockets.clients.forEach((ws) => ws.terminate()),
    close: () => {
      for (const s of [server, signIn]) {
        s?.closeAllConnections();
        s?.close();
      }
      sockets.clients.forEach((ws) => ws.terminate());
    },
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const mock = await startMock({ port: 8080 });
  console.log(`Mock NanoKVM at ${mock.origin} (admin / pässword)`);
}
