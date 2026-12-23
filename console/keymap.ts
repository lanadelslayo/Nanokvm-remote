// USB HID usage codes for the keys the console can send.
export const MOD = { ctrl: 0x01, shift: 0x02, alt: 0x04, meta: 0x08, altgr: 0x40 } as const;

export const KEY: Record<string, number> = {
  Enter: 0x28, Escape: 0x29, Backspace: 0x2a, Tab: 0x2b, Space: 0x2c,
  Minus: 0x2d, Equal: 0x2e, BracketLeft: 0x2f, BracketRight: 0x30, Backslash: 0x31, IntlHash: 0x32,
  Semicolon: 0x33, Quote: 0x34, Backquote: 0x35, Comma: 0x36, Period: 0x37, Slash: 0x38, CapsLock: 0x39,
  PrintScreen: 0x46, ScrollLock: 0x47, Pause: 0x48, Insert: 0x49, Home: 0x4a, PageUp: 0x4b,
  Delete: 0x4c, End: 0x4d, PageDown: 0x4e, ArrowRight: 0x4f, ArrowLeft: 0x50, ArrowDown: 0x51, ArrowUp: 0x52,
  IntlBackslash: 0x64, ContextMenu: 0x65,
};
for (let i = 0; i < 26; i++) KEY['Key' + String.fromCharCode(65 + i)] = 0x04 + i;
for (let i = 1; i <= 9; i++) KEY['Digit' + i] = 0x1d + i;
KEY.Digit0 = 0x27;
for (let i = 1; i <= 12; i++) KEY['F' + i] = 0x39 + i;

export type Layout = 'us' | 'uk';
export type Stroke = [modifiers: number, key: number];

const S = MOD.shift;

function baseLayout(): Record<string, Stroke> {
  const m: Record<string, Stroke> = { '\n': [0, KEY.Enter], '\t': [0, KEY.Tab], ' ': [0, KEY.Space] };
  for (let i = 0; i < 26; i++) {
    m[String.fromCharCode(97 + i)] = [0, 0x04 + i];
    m[String.fromCharCode(65 + i)] = [S, 0x04 + i];
  }
  '1234567890'.split('').forEach((c, i) => (m[c] = [0, 0x1e + i]));
  '!@#$%^&*()'.split('').forEach((c, i) => (m[c] = [S, 0x1e + i]));
  const pairs: [string, string, string][] = [
    ['-', '_', 'Minus'], ['=', '+', 'Equal'], ['[', '{', 'BracketLeft'], [']', '}', 'BracketRight'],
    ['\\', '|', 'Backslash'], [';', ':', 'Semicolon'], ["'", '"', 'Quote'], ['`', '~', 'Backquote'],
    [',', '<', 'Comma'], ['.', '>', 'Period'], ['/', '?', 'Slash'],
  ];
  for (const [lower, upper, code] of pairs) {
    m[lower] = [0, KEY[code]];
    m[upper] = [S, KEY[code]];
  }
  return m;
}

const LAYOUTS: Record<Layout, Record<string, Stroke>> = {
  us: baseLayout(),
  uk: {
    ...baseLayout(),
    '"': [S, KEY.Digit2],
    '@': [S, KEY.Quote],
    '£': [S, KEY.Digit3],
    '€': [MOD.altgr, KEY.Digit4],
    '#': [0, KEY.IntlHash],
    '~': [S, KEY.IntlHash],
    '\\': [0, KEY.IntlBackslash],
    '|': [S, KEY.IntlBackslash],
    '¬': [S, KEY.Backquote],
  },
};

// iOS swaps in typographic characters that no PC keyboard has.
const TYPOGRAPHIC: Record<string, string> = {
  '\u2018': "'", '\u2019': "'", '\u201c': '"', '\u201d': '"',
  '\u2013': '-', '\u2014': '--', '\u2026': '...', '\u00a0': ' ',
};

/** Turns text into key strokes; characters the layout cannot type are returned in `skipped`. */
export function textToStrokes(text: string, layout: Layout): { strokes: Stroke[]; skipped: string[] } {
  const plain = text.replace(/\r\n?/g, '\n').replace(/[\u2018\u2019\u201c\u201d\u2013\u2014\u2026\u00a0]/g, (c) => TYPOGRAPHIC[c]);
  const strokes: Stroke[] = [];
  const skipped: string[] = [];
  for (const char of plain) {
    const stroke = LAYOUTS[layout][char];
    if (stroke) strokes.push(stroke);
    else skipped.push(char);
  }
  return { strokes, skipped };
}
