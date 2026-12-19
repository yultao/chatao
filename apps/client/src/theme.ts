import { createTheme } from '@mui/material/styles';

/**
 * Ink + seafoam — clean messenger, not purple-AI chrome.
 *
 * Light/dark/system via MUI color schemes. The user's choice (default
 * system) persists in localStorage (`mui-mode`, MUI's own key) and
 * InitColorSchemeScript applies it before first paint.
 *
 * Sidebar/ink tokens are CSS variables (`--chatao-*`) defined per scheme in
 * CssBaseline below, so components keep using `ink.*` unchanged. In light
 * mode the sidebar stays dark as before; in dark mode it sits darker than
 * the content area.
 */
export const theme = createTheme({
  // 'data-mui-color-scheme' (not MUI's default 'media' when both schemes
  // exist): with 'media', palette vars follow prefers-color-scheme only and
  // setMode() is a no-op, while --chatao-* vars below follow the attribute —
  // surfaces and text end up in opposite schemes (white on light).
  cssVariables: { colorSchemeSelector: 'data-mui-color-scheme' },
  colorSchemes: {
    light: {
      palette: {
        primary: {
          main: '#0f766e',
          light: '#2dd4bf',
          dark: '#115e59',
          contrastText: '#f5fbfa',
        },
        secondary: {
          main: '#c2410c',
          contrastText: '#fff7ed',
        },
        background: {
          default: '#dfe7ee',
          paper: '#f7fafc',
        },
        text: {
          primary: '#0c1219',
          secondary: '#4a5868',
        },
        divider: 'rgba(15, 23, 32, 0.08)',
        success: { main: '#0d9488' },
        warning: { main: '#d97706' },
        error: { main: '#dc2626' },
        info: { main: '#0369a1' },
      },
    },
    dark: {
      palette: {
        primary: {
          main: '#2dd4bf',
          light: '#5eead4',
          dark: '#0f766e',
          contrastText: '#06231f',
        },
        secondary: {
          main: '#f97316',
          contrastText: '#fff7ed',
        },
        background: {
          default: '#0e151d',
          paper: '#16202b',
        },
        text: {
          primary: '#e8eef3',
          secondary: '#9fb0c0',
        },
        divider: 'rgba(232, 238, 243, 0.12)',
        success: { main: '#2dd4bf' },
        warning: { main: '#fbbf24' },
        error: { main: '#f87171' },
        info: { main: '#38bdf8' },
      },
    },
  },
  typography: {
    fontFamily: '"Figtree", system-ui, sans-serif',
    h1: { fontFamily: '"Syne", sans-serif', fontWeight: 800 },
    h2: { fontFamily: '"Syne", sans-serif', fontWeight: 700 },
    h3: { fontFamily: '"Syne", sans-serif', fontWeight: 700 },
    h4: { fontFamily: '"Syne", sans-serif', fontWeight: 700 },
    h5: { fontFamily: '"Syne", sans-serif', fontWeight: 700 },
    h6: { fontFamily: '"Syne", sans-serif', fontWeight: 600 },
    button: { textTransform: 'none', fontWeight: 600 },
  },
  shape: { borderRadius: 10 },
  components: {
    MuiButton: {
      defaultProps: { disableElevation: true },
      styleOverrides: {
        root: { borderRadius: 8 },
      },
    },
    MuiCssBaseline: {
      styleOverrides: {
        ':root': {
          '--chatao-sidebar': '#0c1219',
          '--chatao-sidebar-muted': '#1a2430',
          '--chatao-sidebar-text': '#c5d0db',
          '--chatao-sidebar-bright': '#f0f4f8',
          '--chatao-body-bg': '#dfe7ee',
          '--chatao-body-image': `
            radial-gradient(ellipse 80% 50% at 10% -10%, rgba(45, 212, 191, 0.18), transparent),
            radial-gradient(ellipse 60% 40% at 100% 0%, rgba(14, 116, 144, 0.12), transparent),
            linear-gradient(180deg, #e8eef3 0%, #d5dee8 100%)
          `,
          '--chatao-code-bg': 'rgba(15, 23, 32, 0.06)',
          '--chatao-panel-bg': 'rgba(247, 250, 252, 0.9)',
          '--chatao-row-alt': 'rgba(15, 23, 32, 0.03)',
          '--chatao-dot-grid': 'rgba(15, 23, 32, 0.05)',
          '--chatao-mention-bot': '#b45309',
          '--chatao-mention-human': '#115e59',
          '--chatao-arrow': 'rgba(74, 88, 104, 0.72)',
          '--chatao-avatar-bg': '#8fa3b5',
          '--chatao-human-avatar-bg': '#52677a',
          '--chatao-scrollbar-thumb': 'rgba(74, 88, 104, 0.35)',
          '--chatao-scrollbar-thumb-hover': 'rgba(74, 88, 104, 0.55)',
        },
        '[data-mui-color-scheme="dark"]': {
          '--chatao-sidebar': '#080d13',
          '--chatao-sidebar-muted': '#131c26',
          '--chatao-sidebar-text': '#aebfce',
          '--chatao-sidebar-bright': '#f0f4f8',
          '--chatao-body-bg': '#0e151d',
          '--chatao-body-image': `
            radial-gradient(ellipse 80% 50% at 10% -10%, rgba(45, 212, 191, 0.10), transparent),
            radial-gradient(ellipse 60% 40% at 100% 0%, rgba(14, 116, 144, 0.10), transparent),
            linear-gradient(180deg, #111a24 0%, #0b1119 100%)
          `,
          '--chatao-code-bg': 'rgba(232, 238, 243, 0.08)',
          '--chatao-panel-bg': 'rgba(22, 32, 43, 0.9)',
          '--chatao-row-alt': 'rgba(232, 238, 243, 0.04)',
          '--chatao-dot-grid': 'rgba(232, 238, 243, 0.06)',
          '--chatao-mention-bot': '#fbbf24',
          '--chatao-mention-human': '#2dd4bf',
          '--chatao-arrow': 'rgba(159, 176, 192, 0.72)',
          '--chatao-avatar-bg': '#3d4f61',
          '--chatao-human-avatar-bg': '#54687c',
          '--chatao-scrollbar-thumb': 'rgba(159, 176, 192, 0.30)',
          '--chatao-scrollbar-thumb-hover': 'rgba(159, 176, 192, 0.50)',
        },
        html: {
          width: '100%',
          height: '100dvh',
          margin: 0,
          padding: 0,
          overflow: 'hidden',
        },
        body: {
          width: '100%',
          height: '100dvh',
          margin: 0,
          padding: 0,
          overflow: 'hidden',
          backgroundColor: 'var(--chatao-body-bg)',
          backgroundImage: 'var(--chatao-body-image)',
        },
        '*': {
          scrollbarWidth: 'thin',
          scrollbarColor: 'var(--chatao-scrollbar-thumb) transparent',
        },
        '*::-webkit-scrollbar': {
          width: 8,
          height: 8,
        },
        '*::-webkit-scrollbar-track': {
          background: 'transparent',
        },
        '*::-webkit-scrollbar-thumb': {
          backgroundColor: 'var(--chatao-scrollbar-thumb)',
          borderRadius: 8,
          border: '2px solid transparent',
          backgroundClip: 'padding-box',
        },
        '*::-webkit-scrollbar-thumb:hover': {
          backgroundColor: 'var(--chatao-scrollbar-thumb-hover)',
        },
        '*::-webkit-scrollbar-corner': {
          background: 'transparent',
        },
        '#root': {
          width: '100%',
          height: '100dvh',
          margin: 0,
          padding: 0,
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column',
        },
      },
    },
  },
});

/**
 * Sidebar/ink tokens. Scheme-aware via CSS variables defined above;
 * accent/botAmber read well on both schemes and stay constant.
 * Note: sidebar tokens are `var()` strings — use them in CSS/sx, not as SVG
 * presentation attributes (fill=/stroke=), which don't resolve var().
 */
export const ink = {
  sidebar: 'var(--chatao-sidebar)',
  sidebarMuted: 'var(--chatao-sidebar-muted)',
  sidebarText: 'var(--chatao-sidebar-text)',
  sidebarBright: 'var(--chatao-sidebar-bright)',
  panelBg: 'var(--chatao-panel-bg)',
  avatarBg: 'var(--chatao-avatar-bg)',
  humanAvatarBg: 'var(--chatao-human-avatar-bg)',
  accent: '#2dd4bf',
  botAmber: '#f59e0b',
};

/** theme-color meta per scheme: match the sidebar/title-bar surface. */
export const THEME_COLOR_META = {
  light: '#0c1219',
  dark: '#080d13',
} as const;
