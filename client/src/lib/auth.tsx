import { type ReactNode, createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { PublicUser } from '../../../shared/protocol.ts';
import { api } from './api.ts';
import { socket } from './socket.ts';
import { useI18n } from './i18n.tsx';

interface Auth {
  user: PublicUser | null;
  loading: boolean;
  /** Call after login/registration/profile updates. */
  setUser: (u: PublicUser | null) => void;
  logout: () => Promise<void>;
  inviteRequired: boolean;
}

const Ctx = createContext<Auth | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUserState] = useState<PublicUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [inviteRequired, setInviteRequired] = useState(false);
  const { setLang } = useI18n();

  const setUser = useCallback(
    (u: PublicUser | null) => {
      setUserState((prev) => {
        if (u && (!prev || prev.id !== u.id) && (u.lang === 'de' || u.lang === 'en')) setLang(u.lang);
        return u;
      });
      if (u && !socket.connected) socket.connect();
      if (!u) socket.disconnect();
    },
    [setLang],
  );

  useEffect(() => {
    api<{ user: PublicUser | null }>('GET', '/me')
      .then((r) => setUser(r.user))
      .catch(() => setUser(null))
      .finally(() => setLoading(false));
    api<{ inviteRequired: boolean }>('GET', '/config')
      .then((r) => setInviteRequired(r.inviteRequired))
      .catch(() => {});
  }, [setUser]);

  // A session that expired while the page was open: the socket gets rejected.
  useEffect(() => {
    const onError = (err: Error) => {
      if (err.message === 'notLoggedIn') setUserState(null);
    };
    socket.on('connect_error', onError);
    return () => {
      socket.off('connect_error', onError);
    };
  }, []);

  const logout = useCallback(async () => {
    await api('POST', '/auth/logout').catch(() => {});
    setUser(null);
  }, [setUser]);

  return <Ctx.Provider value={{ user, loading, setUser, logout, inviteRequired }}>{children}</Ctx.Provider>;
}

export function useAuth(): Auth {
  const v = useContext(Ctx);
  if (!v) throw new Error('AuthProvider missing');
  return v;
}
