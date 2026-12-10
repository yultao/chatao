import { CircularProgress, Box } from '@mui/material';
import { AuthProvider, useAuth } from './auth/AuthContext';
import { LoginPage } from './auth/LoginPage';
import { ChatShell } from './chat/ChatShell';

function Gate() {
  const { user, loading } = useAuth();
  if (loading) {
    return (
      <Box sx={{ height: '100%', display: 'grid', placeItems: 'center' }}>
        <CircularProgress size={28} />
      </Box>
    );
  }
  return user ? <ChatShell /> : <LoginPage />;
}

export default function App() {
  return (
    <AuthProvider>
      <Box sx={{ height: '100%', width: '100%', overflow: 'hidden' }}>
        <Gate />
      </Box>
    </AuthProvider>
  );
}
