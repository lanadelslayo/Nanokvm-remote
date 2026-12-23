import type { Layout } from './keymap';
import type { VideoMode } from './video';

export interface Settings {
  video: VideoMode;
  bitrate: number;
  pointer: 'trackpad' | 'touch' | 'bios';
  speed: number;
  naturalScroll: boolean;
  layout: Layout;
}

const STORE = 'nanokvm-remote';

export const settings: Settings = {
  video: 'direct',
  bitrate: 3000,
  pointer: 'trackpad',
  speed: 1.4,
  naturalScroll: true,
  layout: navigator.language === 'en-GB' ? 'uk' : 'us',
};

export function loadSettings() {
  try {
    Object.assign(settings, JSON.parse(localStorage.getItem(STORE) || '{}'));
  } catch {
    // Keep the defaults.
  }
}

export function set<K extends keyof Settings>(key: K, value: Settings[K]) {
  settings[key] = value;
  try {
    localStorage.setItem(STORE, JSON.stringify(settings));
  } catch {
    // Private storage may be unavailable; the choice still applies to this session.
  }
}
