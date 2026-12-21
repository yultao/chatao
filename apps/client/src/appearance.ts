import { useEffect, useState } from 'react';

/**
 * Appearance has two orthogonal axes:
 *
 * - Style: Normal (ink + seafoam messenger) or Plain (flat text-editor
 *   chrome, avatars hidden). Persisted here in localStorage.
 * - Mode: Light / Dark / System. Owned by MUI (`mui-mode` localStorage
 *   key, `useColorScheme().setMode`).
 *
 * Plain is a style, not a color scheme: main.tsx swaps in `plainTheme`,
 * which carries both a light and a dark plain palette, so Plain + Dark
 * and Plain + System work like any other combination.
 *
 * Migration: Plain used to be a fourth mode (`chatao-plain=1`, and
 * selecting it pinned MUI mode to light). A stored legacy flag reads as
 * style=plain; the MUI mode is left exactly as stored (light, from the
 * old pin), so upgrading changes nothing visually until the user picks
 * a different mode. Writing a style removes the legacy key.
 */

export type AppearanceStyle = 'normal' | 'plain';

export const STYLE_STORAGE_KEY = 'chatao-style';
export const STYLE_CHANGE_EVENT = 'chatao-style-change';
/** Pre-restructure flag: '1' meant Plain (and pinned mode to light). */
export const LEGACY_PLAIN_STORAGE_KEY = 'chatao-plain';

export function resolveAppearanceStyle(
  storedStyle: string | null,
  legacyPlain: string | null,
): AppearanceStyle {
  if (storedStyle === 'plain' || storedStyle === 'normal') return storedStyle;
  return legacyPlain === '1' ? 'plain' : 'normal';
}

export function readAppearanceStyle(): AppearanceStyle {
  try {
    return resolveAppearanceStyle(
      window.localStorage.getItem(STYLE_STORAGE_KEY),
      window.localStorage.getItem(LEGACY_PLAIN_STORAGE_KEY),
    );
  } catch {
    return 'normal';
  }
}

export function writeAppearanceStyle(style: AppearanceStyle): void {
  try {
    window.localStorage.setItem(STYLE_STORAGE_KEY, style);
    window.localStorage.removeItem(LEGACY_PLAIN_STORAGE_KEY);
  } catch {
    // Storage unavailable (private mode): choice lasts this session only.
  }
  window.dispatchEvent(
    new CustomEvent<AppearanceStyle>(STYLE_CHANGE_EVENT, { detail: style }),
  );
}

/** Live style for components that render differently per style. */
export function useAppearanceStyle(): AppearanceStyle {
  const [style, setStyle] = useState(readAppearanceStyle);
  useEffect(() => {
    const onChange = (e: Event) =>
      setStyle((e as CustomEvent<AppearanceStyle>).detail);
    window.addEventListener(STYLE_CHANGE_EVENT, onChange);
    return () => window.removeEventListener(STYLE_CHANGE_EVENT, onChange);
  }, []);
  return style;
}

/**
 * Plain-style shorthand (avatars hidden, flat chrome), independent of
 * light/dark mode. Updates on STYLE_CHANGE_EVENT, no reload.
 */
export function usePlainAppearance(): boolean {
  return useAppearanceStyle() === 'plain';
}
