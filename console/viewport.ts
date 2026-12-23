import type { InputLink } from './input';
import { settings } from './settings';

const TAP_MOVE = 8;
const TAP_TIME = 350;
const HOLD_TIME = 420;
const SCROLL_STEP = 16;
const MAX_ZOOM = 6;
const LEFT = 1;
const RIGHT = 2;

interface Point {
  x: number;
  y: number;
}

/** Shows the remote screen with pan and zoom, and turns touches into mouse input. */
export class Viewport {
  onTap: () => void = () => {};
  onThreeFingerTap: () => void = () => {};
  haptic: () => void = () => {};

  private media: HTMLElement | null = null;
  private width = 16;
  private height = 9;
  private zoom = 1;
  private panX = 0;
  private panY = 0;
  private cursor: Point = { x: 0.5, y: 0.5 };
  private pointer = document.createElement('div');

  constructor(private stage: HTMLElement, private input: InputLink) {
    this.pointer.className = 'pointer';
    stage.append(this.pointer);
    new ResizeObserver(() => this.layout()).observe(stage);
    this.listen();
  }

  setMedia(element: HTMLElement | null) {
    this.media?.remove();
    this.media = element;
    if (element) {
      element.classList.add('media');
      this.stage.prepend(element);
    }
    this.layout();
  }

  setSize(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.layout();
  }

  resetZoom() {
    this.zoom = 1;
    this.panX = this.panY = 0;
    this.layout();
  }

  // Screen rectangle of the video inside the stage, after pan and zoom.
  private rect() {
    const { clientWidth: sw, clientHeight: sh } = this.stage;
    const fit = Math.min(sw / this.width, sh / this.height);
    const w = this.width * fit * this.zoom;
    const h = this.height * fit * this.zoom;
    const maxX = Math.max(0, (w - sw) / 2);
    const maxY = Math.max(0, (h - sh) / 2);
    this.panX = Math.min(maxX, Math.max(-maxX, this.panX));
    this.panY = Math.min(maxY, Math.max(-maxY, this.panY));
    return { x: (sw - w) / 2 + this.panX, y: (sh - h) / 2 + this.panY, w, h };
  }

  layout() {
    const r = this.rect();
    if (this.media) {
      this.media.style.width = `${r.w}px`;
      this.media.style.height = `${r.h}px`;
      this.media.style.transform = `translate(${r.x}px, ${r.y}px)`;
    }
    this.pointer.hidden = settings.pointer !== 'trackpad' || !this.media;
    this.pointer.style.transform = `translate(${r.x + this.cursor.x * r.w}px, ${r.y + this.cursor.y * r.h}px)`;
  }

  private zoomAt(center: Point, factor: number) {
    const before = this.rect();
    const u = (center.x - before.x) / before.w;
    const v = (center.y - before.y) / before.h;
    this.zoom = Math.min(MAX_ZOOM, Math.max(1, this.zoom * factor));
    const after = this.rect();
    this.panX += center.x - (after.x + u * after.w);
    this.panY += center.y - (after.y + v * after.h);
  }

  private moveCursor(dx: number, dy: number) {
    const r = this.rect();
    this.cursor.x = Math.min(1, Math.max(0, this.cursor.x + dx / r.w));
    this.cursor.y = Math.min(1, Math.max(0, this.cursor.y + dy / r.h));
    this.input.moveTo(this.cursor.x, this.cursor.y);
    this.follow();
  }

  // Keeps the pointer in view while zoomed in.
  private follow() {
    const { clientWidth: sw, clientHeight: sh } = this.stage;
    const r = this.rect();
    const px = r.x + this.cursor.x * r.w;
    const py = r.y + this.cursor.y * r.h;
    const mx = sw * 0.18;
    const my = sh * 0.18;
    this.panX += px < mx ? mx - px : px > sw - mx ? sw - mx - px : 0;
    this.panY += py < my ? my - py : py > sh - my ? sh - my - py : 0;
    this.layout();
  }

  private pointAt(p: Point): boolean {
    const r = this.rect();
    const x = (p.x - r.x) / r.w;
    const y = (p.y - r.y) / r.h;
    if (x < 0 || x > 1 || y < 0 || y > 1) return false;
    this.cursor = { x, y };
    this.input.moveTo(x, y);
    this.layout();
    return true;
  }

  private listen() {
    let fingers = 0;
    let moved = false;
    let held = false;
    let started = 0;
    let holdTimer = 0;
    let start: Point = { x: 0, y: 0 };
    let last: Point = { x: 0, y: 0 };
    let lastTime = 0;
    let startSpread = 0;
    let lastSpread = 0;
    let gesture: 'none' | 'zoom' | 'scroll' | 'pan' = 'none';
    let scrolled = 0;

    const read = (event: TouchEvent) => {
      const bounds = this.stage.getBoundingClientRect();
      const points = [...event.touches].map((t) => ({ x: t.clientX - bounds.left, y: t.clientY - bounds.top }));
      const center = {
        x: points.reduce((sum, p) => sum + p.x, 0) / points.length,
        y: points.reduce((sum, p) => sum + p.y, 0) / points.length,
      };
      const spread = points.length > 1 ? Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y) : 0;
      return { center, spread };
    };
    const release = () => {
      if (held) this.input.button(LEFT, false);
      held = false;
      this.pointer.classList.remove('held');
    };
    const press = () => {
      held = true;
      this.pointer.classList.add('held');
      this.input.button(LEFT, true);
    };

    this.stage.addEventListener('touchstart', (event) => {
      event.preventDefault();
      const { center, spread } = read(event);
      clearTimeout(holdTimer);
      if (event.touches.length === event.changedTouches.length) {
        fingers = 0;
        moved = false;
        gesture = 'none';
        scrolled = 0;
        started = event.timeStamp;
      } else if (held) {
        release();
        moved = true;
      }
      fingers = Math.max(fingers, event.touches.length);
      start = last = center;
      lastTime = event.timeStamp;
      startSpread = lastSpread = spread;
      if (fingers === 1) {
        holdTimer = window.setTimeout(() => {
          moved = true;
          this.haptic();
          if (settings.pointer !== 'touch') press();
          else if (this.pointAt(start)) this.input.click(RIGHT);
          else return;
        }, HOLD_TIME);
      }
    }, { passive: false });

    this.stage.addEventListener('touchmove', (event) => {
      event.preventDefault();
      const { center, spread } = read(event);
      const dx = center.x - last.x;
      const dy = center.y - last.y;
      const travel = Math.hypot(center.x - start.x, center.y - start.y);

      if (fingers === 1) {
        if (!moved && travel < TAP_MOVE) return;
        clearTimeout(holdTimer);
        if (settings.pointer === 'touch') {
          if (!moved && this.pointAt(start)) press();
          if (held) this.pointAt(center);
        } else if (moved) {
          const pace = Math.hypot(dx, dy) / Math.max(1, event.timeStamp - lastTime);
          const gain = settings.speed * (1 + Math.min(pace, 2) * 0.7);
          if (settings.pointer === 'bios') this.input.moveBy(dx * gain, dy * gain);
          else this.moveCursor(dx * gain, dy * gain);
        }
        moved = true;
      } else if (event.touches.length === 2) {
        if (gesture === 'none') {
          if (Math.abs(spread - startSpread) > 22) gesture = 'zoom';
          else if (travel > 12) gesture = settings.pointer === 'touch' && this.zoom > 1 ? 'pan' : 'scroll';
          if (gesture === 'none') return;
          moved = true;
        }
        if (gesture === 'scroll') {
          scrolled += settings.naturalScroll ? dy : -dy;
          const steps = Math.trunc(scrolled / SCROLL_STEP);
          if (steps) {
            scrolled -= steps * SCROLL_STEP;
            this.input.wheel(steps);
          }
        } else {
          this.panX += dx;
          this.panY += dy;
          if (gesture === 'zoom' && lastSpread) this.zoomAt(center, spread / lastSpread);
          this.layout();
        }
      }
      last = center;
      lastSpread = spread;
      lastTime = event.timeStamp;
    }, { passive: false });

    const end = (event: TouchEvent) => {
      event.preventDefault();
      clearTimeout(holdTimer);
      if (event.touches.length) {
        // A lifted finger shifts the centre, so restart the deltas from here.
        const { center, spread } = read(event);
        last = center;
        lastSpread = spread;
        return;
      }
      const tap = event.type === 'touchend' && !moved && event.timeStamp - started < TAP_TIME;
      release();
      if (!tap) return;
      if (fingers === 3) return this.onThreeFingerTap();
      if (settings.pointer === 'touch' && !this.pointAt(start)) return this.onTap();
      this.input.click(fingers === 2 ? RIGHT : LEFT);
      this.onTap();
    };
    this.stage.addEventListener('touchend', end, { passive: false });
    this.stage.addEventListener('touchcancel', end, { passive: false });
    this.stage.addEventListener('contextmenu', (event) => event.preventDefault());
  }
}
