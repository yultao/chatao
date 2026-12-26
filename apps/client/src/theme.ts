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
          '--chatao-arrow': 'rgba(124, 58, 237, 0.95)',
          '--chatao-waiting': '#fb923c',
          '--chatao-pending': '#cbd5e1',
          '--chatao-avatar-bg': '#8fa3b5',
          '--chatao-human-avatar-bg': '#52677a',
          '--chatao-scrollbar-thumb': 'rgba(74, 88, 104, 0.35)',
          '--chatao-scrollbar-thumb-hover': 'rgba(74, 88, 104, 0.55)',
          '--chatao-accent': '#2dd4bf',
          '--chatao-bot-amber': '#f59e0b',
          '--chatao-accent-soft': 'rgba(45, 212, 191, 0.08)',
          '--chatao-sidebar-border': 'rgba(197, 208, 219, 0.12)',
          '--chatao-sidebar-faint': 'rgba(197, 208, 219, 0.65)',
          '--chatao-stream-bg': 'rgba(15, 118, 110, 0.08)',
          '--chatao-stream-bg-strong': 'rgba(15, 118, 110, 0.12)',
          '--chatao-stream-border': 'rgba(15, 118, 110, 0.18)',
          '--chatao-mention-bot-bg': 'rgba(245, 158, 11, 0.15)',
          '--chatao-mention-human-bg': 'rgba(15, 118, 110, 0.12)',
          '--chatao-heading-font': '"Syne", sans-serif',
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
          '--chatao-arrow': 'rgba(167, 139, 250, 0.95)',
          '--chatao-waiting': '#ea580c',
          '--chatao-pending': '#52657c',
          '--chatao-avatar-bg': '#3d4f61',
          '--chatao-human-avatar-bg': '#54687c',
          '--chatao-scrollbar-thumb': 'rgba(159, 176, 192, 0.30)',
          '--chatao-scrollbar-thumb-hover': 'rgba(159, 176, 192, 0.50)',
          '--chatao-accent': '#2dd4bf',
          '--chatao-bot-amber': '#f59e0b',
          '--chatao-accent-soft': 'rgba(45, 212, 191, 0.08)',
          '--chatao-sidebar-border': 'rgba(197, 208, 219, 0.12)',
          '--chatao-sidebar-faint': 'rgba(197, 208, 219, 0.65)',
          '--chatao-stream-bg': 'rgba(15, 118, 110, 0.08)',
          '--chatao-stream-bg-strong': 'rgba(15, 118, 110, 0.12)',
          '--chatao-stream-border': 'rgba(15, 118, 110, 0.18)',
          '--chatao-mention-bot-bg': 'rgba(245, 158, 11, 0.15)',
          '--chatao-mention-human-bg': 'rgba(15, 118, 110, 0.12)',
          '--chatao-heading-font': '"Syne", sans-serif',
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
  accent: 'var(--chatao-accent)',
  botAmber: 'var(--chatao-bot-amber)',
};

/** theme-color meta per style+scheme: match the title-bar surface. */
export const THEME_COLOR_META = {
  light: '#0c1219',
  dark: '#080d13',
  plainLight: '#fbfbfa',
  plainDark: '#1c1c1c',
} as const;

/**
 * Plain — text-editor style. One flat paper surface everywhere (sidebar
 * included), neutral gray chrome, same fonts as normal, no seafoam or
 * amber accents, no shadows. Meant to read as a notes/editor window at a
 * glance. Style is orthogonal to mode: this theme carries a light and a
 * dark plain palette, and Light/Dark/System picks between them exactly
 * as in the normal theme. main.tsx swaps this theme in when
 * Profile → Appearance → Style is Plain.
 */
const plainLightPalette = {
  primary: { main: '#555555', light: '#777777', dark: '#333333', contrastText: '#ffffff' },
  secondary: { main: '#777777', contrastText: '#ffffff' },
  background: { default: '#fbfbfa', paper: '#fbfbfa' },
  text: { primary: '#333333', secondary: '#777777' },
  divider: 'rgba(0, 0, 0, 0.09)',
  // Monochrome: status colors are grays; only error (destructive) is red.
  success: { main: '#666666' },
  warning: { main: '#666666' },
  error: { main: '#a94442' },
  info: { main: '#666666' },
  action: {
    hover: 'rgba(0, 0, 0, 0.04)',
    selected: 'rgba(0, 0, 0, 0.06)',
    disabledBackground: 'transparent',
  },
};

const plainDarkPalette = {
  primary: { main: '#bbbbbb', light: '#dddddd', dark: '#999999', contrastText: '#1c1c1c' },
  secondary: { main: '#999999', contrastText: '#1c1c1c' },
  background: { default: '#1c1c1c', paper: '#222222' },
  text: { primary: '#dddddd', secondary: '#999999' },
  divider: 'rgba(255, 255, 255, 0.1)',
  success: { main: '#aaaaaa' },
  warning: { main: '#aaaaaa' },
  error: { main: '#c47a76' },
  info: { main: '#aaaaaa' },
  action: {
    hover: 'rgba(255, 255, 255, 0.05)',
    selected: 'rgba(255, 255, 255, 0.08)',
    disabledBackground: 'transparent',
  },
};

const plainLightVars = {
  '--chatao-sidebar': '#fbfbfa',
  '--chatao-sidebar-muted': '#efefec',
  '--chatao-sidebar-text': '#555555',
  '--chatao-sidebar-bright': '#222222',
  '--chatao-body-bg': '#fbfbfa',
  '--chatao-body-image': 'none',
  '--chatao-code-bg': 'rgba(0, 0, 0, 0.05)',
  '--chatao-panel-bg': '#fbfbfa',
  '--chatao-row-alt': 'rgba(0, 0, 0, 0.03)',
  '--chatao-dot-grid': 'rgba(0, 0, 0, 0.04)',
  '--chatao-mention-bot': '#555555',
  '--chatao-mention-human': '#333333',
  '--chatao-arrow': 'rgba(40, 40, 40, 0.9)',
  '--chatao-waiting': '#a8a8a0',
  '--chatao-pending': '#d8d8d2',
  '--chatao-avatar-bg': '#9a9a94',
  '--chatao-human-avatar-bg': '#7d7d78',
  '--chatao-scrollbar-thumb': 'rgba(0, 0, 0, 0.22)',
  '--chatao-scrollbar-thumb-hover': 'rgba(0, 0, 0, 0.38)',
  '--chatao-accent': '#555555',
  '--chatao-bot-amber': '#777777',
  '--chatao-accent-soft': 'rgba(0, 0, 0, 0.05)',
  '--chatao-sidebar-border': 'rgba(0, 0, 0, 0.09)',
  '--chatao-sidebar-faint': 'rgba(0, 0, 0, 0.45)',
  '--chatao-stream-bg': 'rgba(0, 0, 0, 0.03)',
  '--chatao-stream-bg-strong': 'rgba(0, 0, 0, 0.05)',
  '--chatao-stream-border': 'rgba(0, 0, 0, 0.1)',
  '--chatao-mention-bot-bg': 'rgba(0, 0, 0, 0.06)',
  '--chatao-mention-human-bg': 'rgba(0, 0, 0, 0.06)',
  '--chatao-heading-font': '"Syne", sans-serif',
};

const plainDarkVars = {
  '--chatao-sidebar': '#1c1c1c',
  '--chatao-sidebar-muted': '#262626',
  '--chatao-sidebar-text': '#bbbbbb',
  '--chatao-sidebar-bright': '#eeeeee',
  '--chatao-body-bg': '#1c1c1c',
  '--chatao-body-image': 'none',
  '--chatao-code-bg': 'rgba(255, 255, 255, 0.06)',
  '--chatao-panel-bg': '#222222',
  '--chatao-row-alt': 'rgba(255, 255, 255, 0.03)',
  '--chatao-dot-grid': 'rgba(255, 255, 255, 0.05)',
  '--chatao-mention-bot': '#bbbbbb',
  '--chatao-mention-human': '#dddddd',
  '--chatao-arrow': 'rgba(235, 235, 235, 0.9)',
  '--chatao-waiting': '#8a8a8a',
  '--chatao-pending': '#4a4a4a',
  '--chatao-avatar-bg': '#555555',
  '--chatao-human-avatar-bg': '#666666',
  '--chatao-scrollbar-thumb': 'rgba(255, 255, 255, 0.22)',
  '--chatao-scrollbar-thumb-hover': 'rgba(255, 255, 255, 0.38)',
  '--chatao-accent': '#bbbbbb',
  '--chatao-bot-amber': '#999999',
  '--chatao-accent-soft': 'rgba(255, 255, 255, 0.06)',
  '--chatao-sidebar-border': 'rgba(255, 255, 255, 0.1)',
  '--chatao-sidebar-faint': 'rgba(255, 255, 255, 0.45)',
  '--chatao-stream-bg': 'rgba(255, 255, 255, 0.04)',
  '--chatao-stream-bg-strong': 'rgba(255, 255, 255, 0.07)',
  '--chatao-stream-border': 'rgba(255, 255, 255, 0.12)',
  '--chatao-mention-bot-bg': 'rgba(255, 255, 255, 0.08)',
  '--chatao-mention-human-bg': 'rgba(255, 255, 255, 0.08)',
  '--chatao-heading-font': '"Syne", sans-serif',
};

export const plainTheme = createTheme({
  cssVariables: { colorSchemeSelector: 'data-mui-color-scheme' },
  colorSchemes: {
    light: { palette: plainLightPalette },
    dark: { palette: plainDarkPalette },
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
  shape: { borderRadius: 0 },
  shadows: Array(25).fill('none') as never,
  components: {
    // Text buttons: no fill, no border, gray text; hover darkens and
    // underlines, like a link in a document. Applies to every variant
    // (contained/outlined included) so hardcoded variants in components
    // cannot leak a color block into Plain. Destructive stays red text.
    MuiButton: {
      defaultProps: { disableElevation: true },
      styleOverrides: {
        root: {
          borderRadius: 0,
          backgroundColor: 'transparent',
          border: 'none',
          boxShadow: 'none',
          color: 'var(--mui-palette-text-secondary)',
          '&:hover': {
            backgroundColor: 'transparent',
            border: 'none',
            boxShadow: 'none',
            color: 'var(--mui-palette-text-primary)',
            textDecoration: 'underline',
            textUnderlineOffset: 3,
          },
          '&.Mui-disabled': {
            backgroundColor: 'transparent',
            border: 'none',
            color: 'var(--mui-palette-text-disabled)',
          },
        },
      },
      variants: [
        {
          props: { color: 'error' },
          style: {
            color: 'var(--mui-palette-error-main)',
            '&:hover': { color: 'var(--mui-palette-error-main)' },
          },
        },
      ],
    },
    MuiIconButton: {
      styleOverrides: {
        root: {
          borderRadius: 0,
          color: 'var(--mui-palette-text-secondary)',
          '&:hover': {
            backgroundColor: 'transparent',
            color: 'var(--mui-palette-text-primary)',
          },
        },
      },
    },
    MuiChip: {
      styleOverrides: {
        root: {
          borderRadius: 0,
          backgroundColor: 'transparent',
          border: 'none',
          color: 'var(--mui-palette-text-secondary)',
        },
        deleteIcon: { color: 'var(--mui-palette-text-secondary)' },
      },
    },
    MuiListItemButton: {
      styleOverrides: {
        root: {
          borderRadius: 0,
          '&.Mui-selected': { backgroundColor: 'var(--chatao-accent-soft)' },
          '&.Mui-selected:hover': { backgroundColor: 'var(--chatao-accent-soft)' },
        },
      },
    },
    MuiMenuItem: {
      styleOverrides: {
        root: {
          borderRadius: 0,
          '&.Mui-selected': { backgroundColor: 'var(--chatao-accent-soft)' },
          '&.Mui-selected:hover': { backgroundColor: 'var(--chatao-accent-soft)' },
        },
      },
    },
    MuiTab: {
      styleOverrides: {
        root: {
          color: 'var(--mui-palette-text-secondary)',
          '&.Mui-selected': { color: 'var(--mui-palette-text-primary)' },
        },
      },
    },
    MuiTabs: {
      styleOverrides: {
        indicator: { backgroundColor: 'var(--mui-palette-text-primary)' },
      },
    },
    MuiLink: {
      styleOverrides: {
        root: {
          color: 'var(--mui-palette-text-secondary)',
          textDecorationColor: 'var(--mui-palette-divider)',
          '&:hover': { color: 'var(--mui-palette-text-primary)' },
        },
      },
    },
    MuiAlert: {
      styleOverrides: {
        root: {
          borderRadius: 0,
          backgroundColor: 'transparent',
          border: 'none',
          color: 'var(--mui-palette-text-secondary)',
          paddingLeft: 0,
          paddingRight: 0,
        },
        icon: { color: 'inherit' },
        standardError: { color: 'var(--mui-palette-error-main)' },
      },
    },
    MuiBadge: {
      styleOverrides: {
        badge: {
          backgroundColor: 'var(--mui-palette-text-secondary)',
          color: 'var(--mui-palette-background-paper)',
        },
      },
    },
    MuiToggleButton: {
      styleOverrides: {
        root: {
          border: 'none',
          borderRadius: 0,
          color: 'var(--mui-palette-text-secondary)',
          '&:hover': {
            backgroundColor: 'transparent',
            color: 'var(--mui-palette-text-primary)',
            textDecoration: 'underline',
            textUnderlineOffset: 3,
          },
          '&.Mui-selected': {
            backgroundColor: 'transparent',
            color: 'var(--mui-palette-text-primary)',
            textDecoration: 'underline',
            textUnderlineOffset: 3,
          },
          '&.Mui-selected:hover': { backgroundColor: 'transparent' },
        },
      },
    },
    MuiAccordion: {
      styleOverrides: {
        root: {
          backgroundColor: 'transparent',
          border: 'none',
          boxShadow: 'none',
          '&::before': { display: 'none' },
        },
      },
    },
    MuiPaper: {
      styleOverrides: { root: { borderRadius: 0, backgroundImage: 'none' } },
    },
    MuiDialog: {
      styleOverrides: {
        paper: { border: '1px solid var(--mui-palette-divider)' },
      },
    },
    MuiOutlinedInput: {
      styleOverrides: {
        root: {
          borderRadius: 0,
          '& .MuiOutlinedInput-notchedOutline': {
            borderColor: 'var(--mui-palette-divider)',
          },
          '&:hover .MuiOutlinedInput-notchedOutline': {
            borderColor: 'var(--mui-palette-text-secondary)',
          },
          '&.Mui-focused .MuiOutlinedInput-notchedOutline': {
            borderColor: 'var(--mui-palette-text-secondary)',
            borderWidth: 1,
          },
        },
      },
    },
    MuiCssBaseline: {
      styleOverrides: {
        ':root': plainLightVars,
        '[data-mui-color-scheme="dark"]': plainDarkVars,
        html: { width: '100%', height: '100dvh', margin: 0, padding: 0, overflow: 'hidden' },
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
        '*::-webkit-scrollbar': { width: 8, height: 8 },
        '*::-webkit-scrollbar-track': { background: 'transparent' },
        '*::-webkit-scrollbar-thumb': {
          backgroundColor: 'var(--chatao-scrollbar-thumb)',
          borderRadius: 8,
          border: '2px solid transparent',
          backgroundClip: 'padding-box',
        },
        '*::-webkit-scrollbar-thumb:hover': {
          backgroundColor: 'var(--chatao-scrollbar-thumb-hover)',
        },
        '*::-webkit-scrollbar-corner': { background: 'transparent' },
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
