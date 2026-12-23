import type { Stroke } from './keymap';

const HEARTBEAT = 0;
const KEYBOARD = 1;
const MOUSE = 2;
// Slow enough for BIOS menus, which drop faster reports.
const KEY_INTERVAL_MS = 12;

export type LinkState = 'connecting' | 'open' | 'closed';

/** The /api/ws connection that carries keyboard and mouse reports. */
export class InputLink {
  onState: (state: LinkState) => void = () => {};
  onEvent: (type: string, data: unknown) => void = () => {};

  private socket: WebSocket | null = null;
  private stopped = true;
  private retry = 0;
  private retryTimer = 0;
  private heartbeat = 0;

  private keyQueue: Uint8Array[] = [];
  private keyTimer = 0;

  private buttons = 0;
  private x = 0x4000;
  private y = 0x4000;
  private pendingMove = false;
  private relX = 0;
  private relY = 0;
  private frame = 0;
  relative = false;

  constructor(private url: string) {}

  start() {
    this.stopped = false;
    if (!this.socket) this.connect();
  }

  stop() {
    this.releaseAll();
    this.stopped = true;
    clearTimeout(this.retryTimer);
    this.socket?.close();
  }

  private connect() {
    clearTimeout(this.retryTimer);
    this.onState('connecting');
    const socket = new WebSocket(this.url);
    this.socket = socket;
    socket.onopen = () => {
      this.retry = 0;
      this.onState('open');
      this.heartbeat = window.setInterval(() => this.send([HEARTBEAT]), 10_000);
    };
    socket.onmessage = (event) => {
      try {
        const message = JSON.parse(event.data);
        this.onEvent(message.type, JSON.parse(message.data));
      } catch {
        // Not a status message.
      }
    };
    socket.onclose = () => {
      clearInterval(this.heartbeat);
      this.socket = null;
      this.clearKeys();
      this.buttons = 0;
      this.onState('closed');
      if (!this.stopped) {
        this.retryTimer = window.setTimeout(() => this.connect(), Math.min(500 * 2 ** this.retry++, 8000));
      }
    };
  }

  private send(bytes: number[] | Uint8Array) {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(Uint8Array.from(bytes));
  }

  // --- Keyboard ---

  type(strokes: Stroke[]) {
    for (const [modifiers, key] of strokes) {
      if (modifiers) this.queueKey(modifiers, 0);
      this.queueKey(modifiers, key);
      this.queueKey(0, 0);
    }
  }

  get pendingKeys() {
    return this.keyQueue.length;
  }

  clearKeys() {
    this.keyQueue = [];
  }

  private queueKey(modifiers: number, key: number) {
    if (this.socket?.readyState !== WebSocket.OPEN) return;
    this.keyQueue.push(Uint8Array.of(KEYBOARD, modifiers, 0, key, 0, 0, 0, 0, 0));
    if (!this.keyTimer) this.pumpKeys();
  }

  private pumpKeys = () => {
    const report = this.keyQueue.shift();
    if (!report) {
      this.keyTimer = 0;
      return;
    }
    this.send(report);
    this.keyTimer = window.setTimeout(this.pumpKeys, KEY_INTERVAL_MS);
  };

  // --- Mouse ---

  /** Moves the pointer to a position given as 0..1 of the remote screen. */
  moveTo(x: number, y: number) {
    this.x = Math.floor(0x7fff * Math.min(1, Math.max(0, x))) + 1;
    this.y = Math.floor(0x7fff * Math.min(1, Math.max(0, y))) + 1;
    this.pendingMove = true;
    this.schedule();
  }

  moveBy(dx: number, dy: number) {
    this.relX += dx;
    this.relY += dy;
    this.schedule();
  }

  button(bit: number, down: boolean) {
    this.flush();
    this.buttons = down ? this.buttons | bit : this.buttons & ~bit;
    this.report(0, 0, 0);
  }

  click(bit: number) {
    this.button(bit, true);
    this.button(bit, false);
  }

  /** Positive scrolls up. */
  wheel(steps: number) {
    this.flush();
    this.report(0, 0, Math.max(-127, Math.min(127, steps)));
  }

  releaseAll() {
    this.clearKeys();
    this.send([KEYBOARD, 0, 0, 0, 0, 0, 0, 0, 0]);
    this.buttons = 0;
    this.report(0, 0, 0);
  }

  private schedule() {
    if (!this.frame) this.frame = requestAnimationFrame(() => this.flush());
  }

  private flush() {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    if (this.relative) {
      while (Math.abs(this.relX) >= 1 || Math.abs(this.relY) >= 1) {
        const dx = Math.max(-127, Math.min(127, Math.trunc(this.relX)));
        const dy = Math.max(-127, Math.min(127, Math.trunc(this.relY)));
        this.relX -= dx;
        this.relY -= dy;
        this.report(dx, dy, 0);
      }
    } else if (this.pendingMove) {
      this.report(0, 0, 0);
    }
    this.pendingMove = false;
  }

  private report(dx: number, dy: number, wheel: number) {
    if (this.relative) this.send([MOUSE, this.buttons, dx & 0xff, dy & 0xff, wheel & 0xff]);
    else this.send([MOUSE, this.buttons, this.x & 0xff, this.x >> 8, this.y & 0xff, this.y >> 8, wheel & 0xff]);
  }
}
