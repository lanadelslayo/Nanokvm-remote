// Drives the real console bundle in a phone-sized browser against the mock NanoKVM.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { startMock } from '../mock/server.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const source = readFileSync('src/generated/console.ts', 'utf8');
const script = JSON.parse(source.slice(source.indexOf('= "') + 2, source.lastIndexOf(';')));
const shots = process.env.SHOTS;
if (shots) mkdirSync(shots, { recursive: true });

let browser;
before(async () => (browser = await chromium.launch()));
after(() => browser.close());

async function open(t, { mock: mockOptions, settings, locale = 'en-GB', viewport = { width: 390, height: 844 }, signedIn = true } = {}) {
  const mock = await startMock(mockOptions);
  const context = await browser.newContext({ viewport, hasTouch: true, isMobile: true, locale, deviceScaleFactor: shots ? 2 : 1 });
  t.after(async () => {
    await context.close();
    mock.close();
  });
  context.setDefaultTimeout(6000);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error));
  t.after(() => assert.deepEqual(errors, []));
  if (signedIn) await context.addCookies([{ name: 'nano-kvm-token', value: 'token', url: mock.origin }]);
  await page.addInitScript(`
    window.__messages = [];
    window.ReactNativeWebView = { postMessage: (m) => window.__messages.push(JSON.parse(m).type) };
    window.__NANOKVM_ORIGIN__ = ${JSON.stringify(mock.origin)};
    if (location.origin === window.__NANOKVM_ORIGIN__ && ${JSON.stringify(!!settings)}) localStorage.setItem('nanokvm-remote', ${JSON.stringify(JSON.stringify(settings ?? {}))});
    ${script}`);
  await page.goto(mock.origin, { waitUntil: 'commit' });
  const touch = await context.newCDPSession(page);
  const send = (type, points) => touch.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
  return { mock, page, send, shot: (name) => shots && page.screenshot({ path: `${shots}/${name}.png` }) };
}

const playing = (page) => page.waitForFunction(() => document.querySelector('canvas.media')?.width === 1280 && document.querySelector('.status').hidden);
const mouse = (mock) => mock.state.input.filter((m) => m[0] === 2).map((m) => m.slice(1));
const keys = (mock) => mock.state.input.filter((m) => m[0] === 1).map((m) => [m[1], m[3]]).filter(([, key]) => key);
const position = (m) => [(m[1] | (m[2] << 8)) / 32768, (m[3] | (m[4] << 8)) / 32768];
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check, label) {
  for (let i = 0; i < 60; i++) {
    if (await check()) return;
    await pause(50);
  }
  assert.fail(`Timed out: ${label}`);
}
const clear = async (mock) => {
  await pause(100);
  mock.state.input.length = 0;
};

test('goes through the proxy sign-in and the NanoKVM login, then plays H.264', async (t) => {
  const { mock, page, shot } = await open(t, { mock: { proxyLogin: true }, signedIn: false });
  await page.click('#in');
  await page.fill('[name=password]', 'wrong');
  await shot('login');
  await page.click('text=Sign in');
  await page.waitForSelector('text=invalid username or password');
  await page.fill('[name=password]', 'pässword');
  await page.click('text=Sign in');
  await playing(page);
  await until(() => mock.state.acks > 5, 'frame acknowledgements');
  assert.equal(await page.evaluate(() => window.stockScriptRan), undefined);
  assert.deepEqual(await page.evaluate(() => window.__messages), ['ready']);
  await shot('console-portrait');
});

test('trackpad: drag, tap, two-finger tap, scroll and hold to drag', async (t) => {
  const { mock, page, send } = await open(t);
  await playing(page);
  await clear(mock);

  await send('touchStart', [[100, 300]]);
  for (let x = 110; x <= 200; x += 10) await send('touchMove', [[x, 300]]);
  await send('touchEnd', []);
  await pause(60);
  const moved = mouse(mock);
  assert.ok(position(moved.at(-1))[0] > 0.6, 'pointer moved right');
  assert.ok(Math.abs(position(moved.at(-1))[1] - 0.5) < 0.01, 'pointer stayed level');
  assert.ok(moved.every((m) => m[0] === 0), 'no button while moving');

  await clear(mock);
  await send('touchStart', [[100, 300]]);
  await send('touchEnd', []);
  await until(() => mouse(mock).length >= 2, 'left click');
  assert.deepEqual(mouse(mock).map((m) => m[0]), [1, 0]);

  await clear(mock);
  await send('touchStart', [[100, 300], [160, 300]]);
  await send('touchEnd', []);
  await until(() => mouse(mock).length >= 2, 'right click');
  assert.deepEqual(mouse(mock).map((m) => m[0]), [2, 0]);

  await clear(mock);
  await send('touchStart', [[100, 300], [160, 300]]);
  for (let y = 310; y <= 380; y += 10) await send('touchMove', [[100, y], [160, y]]);
  await send('touchEnd', []);
  await pause(60);
  assert.ok(mouse(mock).length >= 2 && mouse(mock).every((m) => m[0] === 0 && m[5] > 0 && m[5] < 10), 'scrolls up only');

  await clear(mock);
  await send('touchStart', [[100, 300]]);
  await pause(550);
  await send('touchMove', [[130, 300]]);
  await pause(50);
  await send('touchEnd', []);
  await pause(60);
  const drag = mouse(mock).map((m) => m[0]);
  assert.equal(drag[0], 1);
  assert.ok(drag.length >= 3 && drag.at(-1) === 0);
  assert.ok((await page.evaluate(() => window.__messages)).includes('haptic'));
});

test('pinch zooms and direct touch clicks where the finger lands', async (t) => {
  const { mock, page, send, shot } = await open(t, { settings: { pointer: 'touch' } });
  await playing(page);
  const box = () => page.locator('.media').boundingBox();
  const before = await box();
  await clear(mock);
  const target = [before.x + before.width * 0.25, before.y + before.height * 0.75];
  await send('touchStart', [target]);
  await send('touchEnd', []);
  await until(() => mouse(mock).length >= 3, 'tap');
  const [x, y] = position(mouse(mock).at(-1));
  assert.ok(Math.abs(x - 0.25) < 0.01 && Math.abs(y - 0.75) < 0.01, `landed at ${x},${y}`);

  const cy = before.y + before.height / 2;
  await send('touchStart', [[170, cy], [220, cy]]);
  for (let d = 5; d <= 75; d += 5) await send('touchMove', [[170 - d, cy], [220 + d, cy]]);
  await send('touchEnd', []);
  const after = await box();
  assert.ok(after.width > before.width * 2.5, 'zoomed in');
  await clear(mock);
  await send('touchStart', [[195, cy]]);
  await send('touchEnd', []);
  await until(() => mouse(mock).length >= 3, 'tap while zoomed');
  assert.ok(Math.abs(position(mouse(mock).at(-1))[0] - (195 - after.x) / after.width) < 0.01);
  await shot('zoomed');
});

test('BIOS pointer sends relative reports', async (t) => {
  const { mock, page, send } = await open(t, { settings: { pointer: 'bios' } });
  await playing(page);
  await clear(mock);
  await send('touchStart', [[200, 300]]);
  for (let x = 190; x >= 100; x -= 10) await send('touchMove', [[x, 300]]);
  await send('touchEnd', []);
  await pause(60);
  assert.ok(mouse(mock).length && mouse(mock).every((m) => m.length === 4 && m[1] > 127), 'moves left with 4-byte reports');
});

test('types with the UK layout, backspace, sticky modifiers and shortcuts', async (t) => {
  const { mock, page, shot } = await open(t);
  await playing(page);
  await page.click('[aria-label=Keyboard]');
  await clear(mock);
  await page.keyboard.insertText('aB"@£#');
  await until(() => keys(mock).length === 6, 'typed text');
  assert.deepEqual(keys(mock), [[0, 4], [2, 5], [2, 31], [2, 52], [2, 32], [0, 50]]);
  await shot('keyboard');

  await clear(mock);
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Enter');
  await until(() => keys(mock).length === 2, 'backspace and enter');
  assert.deepEqual(keys(mock), [[0, 42], [0, 40]]);

  await clear(mock);
  await page.click('.key:text-is("Ctrl")');
  assert.equal(await page.evaluate(() => document.activeElement.className), 'typing', 'keyboard stays open');
  await page.keyboard.insertText('cc');
  await until(() => keys(mock).length === 2, 'one-shot Ctrl');
  assert.deepEqual(keys(mock), [[1, 6], [0, 6]]);

  await page.click('[aria-label=Shortcuts]');
  await shot('shortcuts');
  await clear(mock);
  await page.click('text=Ctrl+Alt+Del');
  await until(() => keys(mock).length === 1, 'Ctrl+Alt+Del');
  assert.deepEqual(keys(mock), [[5, 0x4c]]);

  await page.click('[aria-label="Type text"]');
  await page.fill('textarea.text', 'hi “you” ☃');
  await clear(mock);
  await page.click('text=Type it');
  await until(() => keys(mock).length === 9, 'pasted text');
  await pause(100);
  await page.waitForSelector('text=Can’t type ☃');
  assert.deepEqual(mock.state.input.at(-1), [1, 0, 0, 0, 0, 0, 0, 0, 0], 'no key left held down');
});

test('power actions need a confirmation', async (t) => {
  const { mock, page, shot } = await open(t);
  await playing(page);
  await page.click('[aria-label^=Power]');
  await shot('power');
  await page.click('text=Force off');
  const presses = () => mock.state.calls.filter((c) => c.path === '/api/vm/gpio');
  assert.equal(presses().length, 0);
  await page.click('.primary.danger');
  await until(() => presses().length === 1, 'power press');
  assert.deepEqual(presses()[0], { path: '/api/vm/gpio', type: 'power', duration: 5000 });
});

test('recovers from a dropped connection and can use MJPEG', async (t) => {
  const { mock, page, shot } = await open(t, { viewport: { width: 844, height: 390 } });
  await playing(page);
  await shot('console-landscape');
  mock.dropSockets();
  await page.waitForSelector('text=Reconnecting');
  await playing(page);
  await page.click('[aria-label=Settings]');
  await shot('settings');
  await page.selectOption('[aria-label=Video]', { label: 'MJPEG (compatible)' });
  await page.waitForFunction(() => document.querySelector('img.media')?.naturalWidth === 1280);
  await until(() => mock.state.videoMode === 0, 'server switched to MJPEG');
});

test('view-only accounts get no input controls', async (t) => {
  const { page } = await open(t, { mock: { permissions: ['console.view'] } });
  await page.waitForSelector('text=View only');
  assert.equal(await page.locator('[aria-label=Keyboard]').count(), 0);
});

test('can hand over to the full NanoKVM interface', async (t) => {
  const { page } = await open(t);
  await playing(page);
  await page.click('[aria-label=Settings]');
  await page.click('text=Full NanoKVM interface');
  await page.waitForSelector('text=Stock NanoKVM page');
});

test('shows what a proxy error page said', async (t) => {
  const { page, shot } = await open(t, { mock: { proxyError: true } });
  await page.waitForSelector('text=(HTTP 403). It said: “Forbidden Certificate not accepted”');
  await shot('proxy-error');
  await page.click('text=Show the original page');
  await page.waitForSelector('text=Stock NanoKVM page');
});
