/**
 * Run: npx tsx apps/client/scripts/test-appearance.ts
 *
 * Style (Normal/Plain) is orthogonal to mode (Light/Dark/System):
 * storage resolution incl. legacy chatao-plain migration, and the plain
 * theme carrying distinct light/dark palettes.
 */
import assert from 'node:assert/strict';
import { resolveAppearanceStyle } from '../src/appearance.ts';
import { THEME_COLOR_META, plainTheme, theme } from '../src/theme.ts';

// Fresh install: no keys -> normal (mode default system is MUI's side).
assert.equal(resolveAppearanceStyle(null, null), 'normal');
// Legacy Plain flag migrates to style=plain.
assert.equal(resolveAppearanceStyle(null, '1'), 'plain');
// Legacy flag absent/other values do not imply plain.
assert.equal(resolveAppearanceStyle(null, '0'), 'normal');
// Explicit style wins over legacy flag in both directions.
assert.equal(resolveAppearanceStyle('normal', '1'), 'normal');
assert.equal(resolveAppearanceStyle('plain', null), 'plain');
// Garbage style falls back to legacy, then normal.
assert.equal(resolveAppearanceStyle('sepia', '1'), 'plain');
assert.equal(resolveAppearanceStyle('sepia', null), 'normal');

// Plain theme: light scheme unchanged from the original plain palette,
// dark scheme is the new plain-dark (flat grays, no teal/amber).
assert.equal(plainTheme.colorSchemes.light.palette.background.default, '#fbfbfa');
assert.equal(plainTheme.colorSchemes.dark.palette.background.default, '#1c1c1c');
assert.equal(plainTheme.colorSchemes.dark.palette.background.paper, '#222222');
assert.equal(plainTheme.colorSchemes.dark.palette.text.primary, '#dddddd');
assert.notEqual(
  plainTheme.colorSchemes.dark.palette.primary.main,
  theme.colorSchemes.dark.palette.primary.main,
);

// theme-color meta follows effective background per style+scheme.
assert.equal(THEME_COLOR_META.plainLight, '#fbfbfa');
assert.equal(THEME_COLOR_META.plainDark, '#1c1c1c');

// Plain de-chat: text buttons (no fill/border), monochrome status colors,
// square corners. Normal theme keeps its solid contained buttons.
const plainButton = plainTheme.components?.MuiButton?.styleOverrides?.root as
  | Record<string, unknown>
  | undefined;
assert.equal(plainButton?.backgroundColor, 'transparent');
assert.equal(plainButton?.border, 'none');
assert.equal(plainButton?.borderRadius, 0);
assert.equal(plainTheme.shape.borderRadius, 0);
assert.equal(
  plainTheme.colorSchemes.light.palette.success.main,
  plainTheme.colorSchemes.light.palette.warning.main,
);
assert.notEqual(
  plainTheme.colorSchemes.light.palette.error.main,
  plainTheme.colorSchemes.light.palette.success.main,
);
assert.equal(theme.shape.borderRadius, 10);

console.log('appearance ok');
