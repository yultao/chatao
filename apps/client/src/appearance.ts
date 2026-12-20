/**
 * Plain (text-editor) appearance flag.
 *
 * MUI color schemes are light/dark only, so Plain is a separate theme
 * (see `plainTheme` in theme.ts) swapped in by main.tsx. The choice
 * persists in localStorage; selecting Plain also pins MUI mode to light,
 * and selecting Light/Dark/System clears the flag.
 */
export const PLAIN_STORAGE_KEY = 'chatao-plain';
export const PLAIN_CHANGE_EVENT = 'chatao-plain-change';

export function readPlainAppearance(): boolean {
  try {
    return window.localStorage.getItem(PLAIN_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function writePlainAppearance(plain: boolean): void {
  try {
    if (plain) window.localStorage.setItem(PLAIN_STORAGE_KEY, '1');
    else window.localStorage.removeItem(PLAIN_STORAGE_KEY);
  } catch {
    // Storage unavailable (private mode): choice lasts this session only.
  }
  window.dispatchEvent(new CustomEvent<boolean>(PLAIN_CHANGE_EVENT, { detail: plain }));
}
