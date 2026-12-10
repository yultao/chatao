import { CircularProgress, Box } from '@mui/material';
import { AuthProvider, useAuth } from './auth/AuthContext';
import { LoginPage } from './auth/LoginPage';
import { ChatShell } from './chat/ChatShell';

function Gate() {
  const { user, loading } = useAuth();
  if (loading) {
    return (
      <Box
        sx={{
          flex: 1,
          minHeight: 0,
          width: '100%',
          height: '100%',
          display: 'grid',
          placeItems: 'center',
        }}
      >
        <CircularProgress size={28} />
      </Box>
    );
  }
  return user ? <ChatShell /> : <LoginPage />;
}

export default function App() {
  return (
    <AuthProvider>
      <Box
        sx={{
          flex: 1,
          minHeight: 0,
          minWidth: 0,
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
      >
        <Gate />
      </Box>
    </AuthProvider>
  );
}
