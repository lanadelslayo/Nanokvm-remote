import type { InputLink } from './input';
import { KEY, MOD, Stroke, textToStrokes } from './keymap';
import { settings } from './settings';
import { h } from './dom';

type Modifier = 'ctrl' | 'alt' | 'shift' | 'meta';
const MODIFIERS: Modifier[] = ['ctrl', 'alt', 'shift', 'meta'];
const PADDING = '\u200b'.repeat(40);

/** The iOS keyboard plus a row of the PC keys it lacks. */
export class Keyboard {
  readonly field = h('textarea', {
    class: 'typing', autocapitalize: 'off', autocomplete: 'off', autocorrect: 'off', spellcheck: 'false', 'aria-label': 'Type to the remote computer',
  }) as HTMLTextAreaElement;
  readonly row = h('div', { class: 'keys' });
  onVisible: (visible: boolean) => void = () => {};
  onSkipped: (chars: string[]) => void = () => {};

  // 1 applies to the next key, 2 stays on until tapped again.
  private modifiers: Record<Modifier, 0 | 1 | 2> = { ctrl: 0, alt: 0, shift: 0, meta: 0 };
  private modifierKeys = {} as Record<Modifier, HTMLElement>;
  private value = PADDING;
  private composing = false;

  constructor(private input: InputLink) {
    this.buildRow();
    this.reset();
    this.field.addEventListener('compositionstart', () => (this.composing = true));
    this.field.addEventListener('compositionend', () => {
      this.composing = false;
      this.read();
    });
    this.field.addEventListener('input', () => !this.composing && this.read());
    this.field.addEventListener('keydown', (event) => this.hardwareKey(event));
    this.field.addEventListener('focus', () => this.onVisible(true));
    this.field.addEventListener('blur', () => {
      this.clearModifiers();
      this.onVisible(false);
    });
  }

  toggle() {
    if (document.activeElement === this.field) this.field.blur();
    else this.field.focus();
  }

  sendText(text: string) {
    const { strokes, skipped } = textToStrokes(text, settings.layout);
    this.input.type(strokes);
    if (skipped.length) this.onSkipped(skipped);
  }

  press(key: number, extra = 0) {
    this.input.type([this.modify([extra, key])]);
  }

  // Comparing the field with its previous value also covers dictation, swipe typing and key repeat.
  private read() {
    const next = this.field.value;
    let same = 0;
    while (same < this.value.length && this.value[same] === next[same]) same++;
    const removed = this.value.length - same;
    this.input.type(Array.from({ length: removed }, () => this.modify([0, KEY.Backspace])));
    const { strokes, skipped } = textToStrokes(next.slice(same).replace(/\u200b/g, ''), settings.layout);
    this.input.type(strokes.map((stroke) => this.modify(stroke)));
    if (skipped.length) this.onSkipped(skipped);
    this.value = next;
    if (next.length < 10 || next.length > 200) this.reset();
  }

  private reset() {
    this.value = this.field.value = PADDING;
    this.field.setSelectionRange(PADDING.length, PADDING.length);
  }

  private hardwareKey(event: KeyboardEvent) {
    const chord = event.ctrlKey || event.metaKey || event.altKey;
    const named = event.key.length > 1 && event.code in KEY && !['Backspace', 'Enter', 'Space'].includes(event.code);
    if (!named && !(chord && event.code in KEY && (event.ctrlKey || event.metaKey))) return;
    event.preventDefault();
    this.press(
      KEY[event.code],
      (event.ctrlKey ? MOD.ctrl : 0) | (event.metaKey ? MOD.meta : 0) | (event.altKey ? MOD.alt : 0) | (event.shiftKey ? MOD.shift : 0),
    );
  }

  private modify([modifiers, key]: Stroke): Stroke {
    for (const name of MODIFIERS) {
      if (this.modifiers[name]) modifiers |= MOD[name];
      if (this.modifiers[name] === 1) this.modifiers[name] = 0;
    }
    this.paintModifiers();
    return [modifiers, key];
  }

  private clearModifiers() {
    for (const name of MODIFIERS) this.modifiers[name] = 0;
    this.paintModifiers();
  }

  private paintModifiers() {
    for (const name of MODIFIERS) {
      const key = this.modifierKeys[name];
      key.dataset.state = String(this.modifiers[name]);
      key.setAttribute('aria-pressed', String(this.modifiers[name] > 0));
    }
  }

  private buildRow() {
    const modifier = (label: string, name: Modifier) => {
      const key = this.key(label, () => {
        this.modifiers[name] = ((this.modifiers[name] + 1) % 3) as 0 | 1 | 2;
        this.paintModifiers();
      });
      this.modifierKeys[name] = key;
      return key;
    };
    const send = (label: string, code: string, name = label) => this.key(label, () => this.press(KEY[code]), true, name);
    this.row.append(
      send('Esc', 'Escape', 'Escape'), send('Tab', 'Tab'),
      modifier('Ctrl', 'ctrl'), modifier('Alt', 'alt'), modifier('Shift', 'shift'), modifier('Win', 'meta'),
      send('←', 'ArrowLeft', 'Left'), send('↑', 'ArrowUp', 'Up'), send('↓', 'ArrowDown', 'Down'), send('→', 'ArrowRight', 'Right'),
      send('Del', 'Delete', 'Delete'), send('Home', 'Home'), send('End', 'End'),
      send('PgUp', 'PageUp', 'Page up'), send('PgDn', 'PageDown', 'Page down'), send('Ins', 'Insert', 'Insert'),
      ...Array.from({ length: 12 }, (_, i) => send(`F${i + 1}`, `F${i + 1}`)),
      send('PrtSc', 'PrintScreen', 'Print screen'),
    );
    this.paintModifiers();
  }

  private key(label: string, action: () => void, repeats = false, name = label) {
    const key = h('button', { class: 'key', type: 'button', 'aria-label': name }, label);
    let timer = 0;
    let repeated = false;
    const stop = () => {
      clearTimeout(timer);
      clearInterval(timer);
    };
    // Keeps focus in the text field, so the iOS keyboard stays open.
    key.addEventListener('mousedown', (event) => event.preventDefault());
    key.addEventListener('pointerdown', () => {
      repeated = false;
      if (repeats) {
        timer = window.setTimeout(() => {
          repeated = true;
          timer = window.setInterval(action, 70);
        }, 400);
      }
    });
    for (const type of ['pointerup', 'pointercancel', 'pointerleave']) key.addEventListener(type, stop);
    key.addEventListener('click', () => !repeated && action());
    return key;
  }
}
