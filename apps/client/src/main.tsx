import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { CssBaseline, InitColorSchemeScript, ThemeProvider } from '@mui/material';
import { useColorScheme } from '@mui/material/styles';
import App from './App';
import './index.css';
import { PLAIN_CHANGE_EVENT, readPlainAppearance } from './appearance';
import { THEME_COLOR_META, plainTheme, theme } from './theme';

/** Keep the PWA/Dock title bar (theme-color meta) matched to the scheme. */
function ThemeColorMeta({ plain }: { plain: boolean }) {
  const { colorScheme } = useColorScheme();
  useEffect(() => {
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute(
        'content',
        plain
          ? THEME_COLOR_META.plain
          : colorScheme === 'dark'
            ? THEME_COLOR_META.dark
            : THEME_COLOR_META.light,
      );
    }
  }, [colorScheme, plain]);
  return null;
}

/**
 * Plain appearance swaps the whole theme (MUI schemes are light/dark only).
 * The flag lives in localStorage; Profile → Appearance writes it and fires
 * PLAIN_CHANGE_EVENT so the swap happens without a reload.
 */
function Root() {
  const [plain, setPlain] = useState(readPlainAppearance);
  useEffect(() => {
    const onChange = (e: Event) => setPlain((e as CustomEvent<boolean>).detail);
    window.addEventListener(PLAIN_CHANGE_EVENT, onChange);
    return () => window.removeEventListener(PLAIN_CHANGE_EVENT, onChange);
  }, []);
  return (
    <ThemeProvider theme={plain ? plainTheme : theme} defaultMode="system">
      <CssBaseline />
      <ThemeColorMeta plain={plain} />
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
