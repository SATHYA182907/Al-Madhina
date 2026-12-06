import { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { getSession, setSession, setUnauthorizedHandler, post } from './api.js';
import { connectSocket, disconnectSocket } from './socket.js';

const AuthCtx = createContext(null);

export function AuthProvider({ children }) {
  const [session, setS] = useState(() => {
    const s = getSession();
    if (s?.token) connectSocket();
    return s;
  });

  const signIn = useCallback(s => { setSession(s); connectSocket(); setS(s); }, []);
  const signOut = useCallback(async () => {
    try { await post('/auth/logout'); } catch { /* already logged out */ }
    setSession(null); disconnectSocket(); setS(null);
  }, []);

  useEffect(() => setUnauthorizedHandler(() => { setSession(null); disconnectSocket(); setS(null); }), []);

  const can = useCallback(p => !!session?.permissions?.includes(p), [session]);
  return <AuthCtx.Provider value={{ user: session?.user, session, can, signIn, signOut }}>{children}</AuthCtx.Provider>;
}

export const useAuth = () => useContext(AuthCtx);
