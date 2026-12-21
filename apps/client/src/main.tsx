import { StrictMode, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { CssBaseline, InitColorSchemeScript, ThemeProvider } from '@mui/material';
import { useColorScheme } from '@mui/material/styles';
import App from './App';
import './index.css';
import { useAppearanceStyle, type AppearanceStyle } from './appearance';
import { THEME_COLOR_META, plainTheme, theme } from './theme';

/** Keep the PWA/Dock title bar (theme-color meta) matched to style+scheme. */
function ThemeColorMeta({ style }: { style: AppearanceStyle }) {
  const { colorScheme } = useColorScheme();
  useEffect(() => {
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute(
        'content',
        style === 'plain'
          ? colorScheme === 'dark'
            ? THEME_COLOR_META.plainDark
            : THEME_COLOR_META.plainLight
          : colorScheme === 'dark'
            ? THEME_COLOR_META.dark
            : THEME_COLOR_META.light,
      );
    }
  }, [colorScheme, style]);
  return null;
}

/**
 * Style (Normal/Plain) and mode (Light/Dark/System) are orthogonal:
 * style swaps the theme object, MUI mode picks the scheme inside it.
 * Both themes carry light+dark palettes, so Plain can be dark too.
 * Style persists via appearance.ts; mode via MUI's own storage.
 */
function Root() {
  const style = useAppearanceStyle();
  return (
    <ThemeProvider theme={style === 'plain' ? plainTheme : theme} defaultMode="system">
      <CssBaseline />
      <ThemeColorMeta style={style} />
      <App />
    </ThemeProvider>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <InitColorSchemeScript defaultMode="system" />
    <Root />
  </StrictMode>,
);
