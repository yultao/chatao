import { StrictMode, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { CssBaseline, InitColorSchemeScript, ThemeProvider } from '@mui/material';
import { useColorScheme } from '@mui/material/styles';
import App from './App';
import './index.css';
import { THEME_COLOR_META, theme } from './theme';

/** Keep the PWA/Dock title bar (theme-color meta) matched to the scheme. */
function ThemeColorMeta() {
  const { colorScheme } = useColorScheme();
  useEffect(() => {
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute(
        'content',
        colorScheme === 'dark' ? THEME_COLOR_META.dark : THEME_COLOR_META.light,
      );
    }
  }, [colorScheme]);
  return null;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <InitColorSchemeScript defaultMode="system" />
    <ThemeProvider theme={theme} defaultMode="system">
      <CssBaseline />
      <ThemeColorMeta />
      <App />
    </ThemeProvider>
  </StrictMode>,
);
