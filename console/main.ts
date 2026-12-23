import { api, ApiError } from './api';
import { h, icon } from './dom';
import { InputLink } from './input';
import { Keyboard } from './keyboard';
import { KEY, MOD } from './keymap';
import { loadSettings, set, settings, Settings } from './settings';
import { directSupported, startDirect, startMjpeg, VideoStream } from './video';
import { Viewport } from './viewport';

declare const __CSS__: string;

type NativeMessage = { type: 'ready' | 'exit' | 'haptic' | 'stock' };

function tellApp(type: NativeMessage['type']) {
  (window as any).ReactNativeWebView?.postMessage(JSON.stringify({ type }));
}

const app = h('div', { id: 'app' });

function page(...content: (Node | string)[]) {
  app.className = '';
  app.replaceChildren(h('div', { class: 'page' }, h('div', {}, ...content)));
}

function showProblem(error: unknown) {
  page(
    h('h1', {}, 'Can’t reach the NanoKVM'),
    h('p', {}, error instanceof Error ? error.message : String(error)),
    h('button', { class: 'wide primary', click: () => location.reload() }, 'Try again'),
    h('button', { class: 'wide', click: openStock }, 'Show the original page'),
    h('button', { class: 'wide', click: () => tellApp('exit') }, 'Connection settings'),
  );
}

function openStock() {
  sessionStorage.setItem('nanokvm-stock', '1');
  tellApp('stock');
  location.reload();
}

async function begin() {
  page(h('p', {}, 'Connecting…'));
  try {
    const account = await api.account();
    startConsole(!account?.permissions || account.role === 'admin' || account.permissions.includes('console.control'));
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) showLogin();
    else showProblem(error);
  }
}

function showLogin() {
  const username = h('input', { class: 'text', name: 'username', autocomplete: 'username', autocapitalize: 'off', autocorrect: 'off', placeholder: 'Username', 'aria-label': 'Username', value: 'admin' }) as HTMLInputElement;
  const password = h('input', { class: 'text', name: 'password', type: 'password', autocomplete: 'current-password', placeholder: 'Password', 'aria-label': 'Password' }) as HTMLInputElement;
  const button = h('button', { class: 'wide primary', type: 'submit' }, 'Sign in') as HTMLButtonElement;
  const error = h('p', { class: 'error', role: 'alert' });
  page(
    h('h1', {}, 'NanoKVM account'),
    h('p', {}, 'Use the username and password you set on the NanoKVM itself.'),
    h('form', {
      submit: async (event: Event) => {
        event.preventDefault();
        button.disabled = true;
        error.textContent = '';
        try {
          await api.login(username.value.trim(), password.value);
          password.blur();
          await begin();
        } catch (failure) {
          error.textContent = (failure as Error).message;
          button.disabled = false;
        }
      },
    }, username, password, button, error),
    h('button', { class: 'wide', click: () => tellApp('exit') }, 'Connection settings'),
  );
}

function startConsole(canControl: boolean) {
  const wsBase = location.origin.replace(/^http/, 'ws');
  const input = new InputLink(`${wsBase}/api/ws`);
  const stage = h('div', { class: 'stage' });
  const status = h('div', { class: 'status', role: 'status' });
  const viewport = new Viewport(stage, input);
  const keyboard = new Keyboard(input);
  stage.append(status);

  // --- Status line: a short-lived notice wins over lasting problems. ---
  let linkMessage = 'Connecting…';
  let videoMessage = '';
  let captureMessage = '';
  let notice = '';
  let noticeTimer = 0;
  const paintStatus = () => {
    status.textContent = notice || linkMessage || captureMessage || videoMessage;
    status.hidden = !status.textContent;
  };
  const notify = (message: string) => {
    notice = message;
    clearTimeout(noticeTimer);
    noticeTimer = window.setTimeout(() => {
      notice = '';
      paintStatus();
    }, 3500);
    paintStatus();
  };
  const attempt = async (work: Promise<unknown>, done?: string) => {
    try {
      await work;
      if (done) notify(done);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) return location.reload();
      notify((error as Error).message);
    }
  };

  let lostLinks = 0;
  input.onState = (state) => {
    if (state === 'open') {
      lostLinks = 0;
      linkMessage = canControl ? '' : 'View only: your account cannot control this computer';
    } else if (state === 'closed') {
      lostLinks++;
      linkMessage = 'Reconnecting…';
      // Repeated refusals usually mean a sign-in ran out, which only this request can tell.
      if (lostLinks === 3) api.account().catch((error) => { stopAll(); if (error.status === 401) showLogin(); else showProblem(error); });
    }
    paintStatus();
  };
  input.onEvent = (type, data: any) => {
    if (type !== 'capture-status') return;
    captureMessage = data.ok ? '' : `No picture: ${data.message || 'no HDMI signal'}`;
    paintStatus();
  };

  // --- Video ---
  let video: VideoStream | null = null;
  const startVideo = async () => {
    video?.stop();
    video = null;
    viewport.setMedia(null);
    if (settings.video === 'direct' && !directSupported()) set('video', 'mjpeg');
    const mode = settings.video;
    await attempt((async () => {
      await api.screen('type', mode === 'direct' ? 1 : 0);
      await api.screen('quality', mode === 'direct' ? settings.bitrate : 80);
    })());
    if (mode !== settings.video || video || document.hidden) return;
    const callbacks = {
      onSize: (width: number, height: number) => viewport.setSize(width, height),
      onState: (state: string) => {
        videoMessage = state === 'playing' ? '' : state === 'stalled' ? 'Picture paused: no new video is arriving' : 'Starting video…';
        paintStatus();
      },
      onUnsupported: () => {
        set('video', 'mjpeg');
        notify('Switched to MJPEG video because H.264 did not work here');
        void startVideo();
      },
    };
    video = mode === 'direct'
      ? startDirect(`${wsBase}/api/stream/h264/direct`, callbacks)
      : startMjpeg('/api/stream/mjpeg', callbacks);
    viewport.setMedia(video.element);
  };

  // --- Sheets ---
  const openSheet = (title: string, ...content: (Node | string)[]) => {
    keyboard.field.blur();
    const shade = h('div', { class: 'shade' });
    const close = () => shade.remove();
    shade.append(h('div', { class: 'sheet', role: 'dialog', 'aria-label': title },
      h('header', {}, h('h2', {}, title), h('button', { class: 'close', click: close }, 'Done')), ...content));
    shade.addEventListener('click', (event) => event.target === shade && close());
    app.querySelector('.shade')?.remove();
    app.append(shade);
    return close;
  };
  const row = (label: string, detail: string, action: () => void, extra = '') =>
    h('button', { class: `wide ${extra}`, click: action }, label, detail ? h('small', {}, detail) : null);

  const openPower = () => {
    const confirm = (title: string, detail: string, type: 'power' | 'reset', duration: number) => {
      const close = openSheet(title, h('p', {}, detail),
        h('button', { class: 'wide primary danger', click: () => { close(); void attempt(api.press(type, duration), 'Sent'); } }, title),
        h('button', { class: 'wide', click: openPower }, 'Cancel'));
    };
    openSheet('Power',
      row('Press power button', 'Turns the computer on, or asks it to shut down', () => confirm('Press power button', 'This is a short press of the computer’s power button.', 'power', 800)),
      row('Reset', 'Restarts immediately', () => confirm('Reset', 'The computer restarts immediately. Unsaved work is lost.', 'reset', 800), 'danger'),
      row('Force off', 'Holds the power button for 5 seconds', () => confirm('Force off', 'The computer turns off immediately. Unsaved work is lost.', 'power', 5000), 'danger'));
  };

  const openShortcuts = () => {
    const { ctrl, alt, shift, meta } = MOD;
    const combos: [string, number, string][] = [
      ['Ctrl+Alt+Del', ctrl | alt, 'Delete'], ['Ctrl+Shift+Esc', ctrl | shift, 'Escape'],
      ['Alt+Tab', alt, 'Tab'], ['Alt+F4', alt, 'F4'], ['Win+L', meta, 'KeyL'], ['Win+R', meta, 'KeyR'],
      ['Win+D', meta, 'KeyD'], ['Ctrl+C', ctrl, 'KeyC'], ['Ctrl+V', ctrl, 'KeyV'], ['Ctrl+Z', ctrl, 'KeyZ'],
      ['Ctrl+Alt+F1', ctrl | alt, 'F1'], ['Ctrl+Alt+F2', ctrl | alt, 'F2'],
    ];
    const close = openSheet('Shortcuts', h('div', { class: 'grid' },
      ...combos.map(([label, modifiers, key]) => row(label, '', () => { input.type([[modifiers, KEY[key]]]); close(); }))));
  };

  const openPaste = () => {
    const text = h('textarea', { class: 'text', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', placeholder: 'Text to type on the remote computer', 'aria-label': 'Text to type' }) as HTMLTextAreaElement;
    const close = openSheet('Type text',
      h('p', {}, `Sent as key presses for a ${settings.layout === 'uk' ? 'UK' : 'US'} keyboard, so it also works in a BIOS or on a login screen.`),
      text,
      h('button', { class: 'wide primary', click: () => { const value = text.value; close(); keyboard.sendText(value); } }, 'Type it'),
      h('button', { class: 'wide', click: () => { input.clearKeys(); notify('Typing stopped'); close(); } }, 'Stop typing'));
    text.focus();
  };

  const openSettings = () => {
    const choice = <K extends keyof Settings>(label: string, key: K, options: [Settings[K], string][], changed: () => void = () => {}) => {
      const select = h('select', {
        'aria-label': label,
        change: () => { set(key, options[select.selectedIndex][0]); changed(); },
      }, ...options.map(([, name]) => h('option', {}, name))) as HTMLSelectElement;
      select.selectedIndex = options.findIndex(([value]) => value === settings[key]);
      return h('label', { class: 'setting' }, label, select);
    };
    openSheet('Settings',
      choice('Pointer', 'pointer', [['trackpad', 'Trackpad'], ['touch', 'Direct touch'], ['bios', 'Trackpad for BIOS']], applyPointer),
      choice('Pointer speed', 'speed', [[0.8, 'Slow'], [1.4, 'Normal'], [2.2, 'Fast']]),
      choice('Scrolling', 'naturalScroll', [[true, 'Content follows fingers'], [false, 'Reversed']]),
      choice('Remote keyboard', 'layout', [['uk', 'UK'], ['us', 'US']]),
      choice('Video', 'video', [['direct', 'H.264 (smooth)'], ['mjpeg', 'MJPEG (compatible)']], startVideo),
      choice('Picture quality', 'bitrate', [[1000, 'Low data'], [2000, 'Medium'], [3000, 'High'], [5000, 'Best']], startVideo),
      row('Fix keyboard and mouse', 'Resets the NanoKVM’s USB connection', () => void attempt(api.resetHid(), 'Keyboard and mouse reset')),
      row('Full NanoKVM interface', 'For ISO images, scripts, terminal and device settings', openStock),
      row('Sign out of the NanoKVM', '', () => { stopAll(); void api.logout().catch(() => {}).then(showLogin); }),
      row('Disconnect', 'Goes back to connection settings', () => { stopAll(); tellApp('exit'); }));
  };

  const applyPointer = () => {
    input.releaseAll();
    input.relative = settings.pointer === 'bios';
    viewport.layout();
  };

  // --- Toolbar ---
  const tool = (name: Parameters<typeof icon>[0], label: string, action: () => void) => {
    const button = h('button', { class: 'tool', 'aria-label': label, click: action }, icon(name), h('span', { class: 'label' }, label));
    button.addEventListener('mousedown', (event) => event.preventDefault());
    return button;
  };
  const keyboardTool = tool('keyboard', 'Keyboard', () => keyboard.toggle());
  const powerTool = tool('power', 'Power', openPower);
  const powerLed = powerTool.querySelector('.icon')!;
  powerLed.classList.add('led');

  app.replaceChildren(
    stage,
    canControl ? keyboard.row : '',
    h('div', { class: 'bar' },
      canControl && keyboardTool, canControl && tool('paste', 'Type text', openPaste), canControl && tool('combo', 'Shortcuts', openShortcuts),
      powerTool, tool('settings', 'Settings', openSettings)),
    keyboard.field,
  );
  keyboard.onVisible = (visible) => {
    app.classList.toggle('typing-open', visible);
    keyboardTool.classList.toggle('on', visible);
  };
  keyboard.onSkipped = (chars) => notify(`Can’t type ${[...new Set(chars)].slice(0, 5).join(' ')} on this keyboard layout`);
  viewport.haptic = () => tellApp('haptic');
  viewport.onThreeFingerTap = () => keyboard.toggle();

  const refreshLed = () =>
    !document.hidden && api.leds().then((leds) => {
      powerLed.classList.toggle('lit', leds.pwr);
      powerTool.setAttribute('aria-label', `Power, computer is ${leds.pwr ? 'on' : 'off'}`);
    }).catch(() => {});
  const ledTimer = window.setInterval(refreshLed, 5000);

  // iOS drops sockets in the background, so stop cleanly and start again on return.
  const visibility = () => {
    if (document.hidden) {
      input.stop();
      video?.stop();
      video = null;
    } else {
      input.start();
      void startVideo();
      void refreshLed();
    }
  };
  document.addEventListener('visibilitychange', visibility);

  function stopAll() {
    document.removeEventListener('visibilitychange', visibility);
    clearInterval(ledTimer);
    input.stop();
    video?.stop();
    video = null;
  }

  applyPointer();
  paintStatus();
  input.start();
  void startVideo();
  void refreshLed();
}

function mount() {
  document.documentElement.innerHTML = '<head></head><body></body>';
  document.head.append(
    h('meta', { name: 'viewport', content: 'width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover' }),
    h('title', {}, 'NanoKVM'),
    h('style', {}, __CSS__),
  );
  document.body.append(app);
  // The iOS keyboard covers the page instead of resizing it, so follow the visible area.
  const viewport = window.visualViewport;
  const fit = () => {
    if (!viewport) return;
    app.style.height = `${viewport.height}px`;
    app.style.transform = `translateY(${viewport.offsetTop}px)`;
  };
  viewport?.addEventListener('resize', fit);
  viewport?.addEventListener('scroll', fit);
  fit();
  loadSettings();
  tellApp('ready');
  void begin();
}

/** Runs before NanoKVM's own page: stops it from loading and shows this console instead. */
(function takeOver() {
  if (window.top !== window || location.origin !== (window as any).__NANOKVM_ORIGIN__) return;
  if (sessionStorage.getItem('nanokvm-stock')) return tellApp('stock');
  const start = () => {
    window.stop();
    mount();
  };
  // iOS injects this once the root element exists. Stopping any earlier races with the page's parser.
  if (document.documentElement) return start();
  new MutationObserver((_, observer) => {
    if (!document.documentElement) return;
    observer.disconnect();
    start();
  }).observe(document, { childList: true });
})();
