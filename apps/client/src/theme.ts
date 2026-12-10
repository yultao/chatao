import { createTheme } from '@mui/material/styles';

/** Ink + seafoam — clean messenger, not purple-AI chrome. */
export const theme = createTheme({
  cssVariables: true,
  palette: {
    mode: 'light',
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
          backgroundColor: '#dfe7ee',
          backgroundImage: `
            radial-gradient(ellipse 80% 50% at 10% -10%, rgba(45, 212, 191, 0.18), transparent),
            radial-gradient(ellipse 60% 40% at 100% 0%, rgba(14, 116, 144, 0.12), transparent),
            linear-gradient(180deg, #e8eef3 0%, #d5dee8 100%)
          `,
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

export const ink = {
  sidebar: '#0c1219',
  sidebarMuted: '#1a2430',
  sidebarText: '#c5d0db',
  sidebarBright: '#f0f4f8',
  accent: '#2dd4bf',
  botAmber: '#f59e0b',
};
