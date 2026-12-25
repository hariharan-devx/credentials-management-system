import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { useNavigate } from 'react-router-dom';
import type { UserDto } from '@vault/shared';
import { authApi } from '../api/auth';
import { setOnUnauthorized } from '../api/client';

export interface AuthContextValue {
  user: UserDto | null;
  isLoading: boolean;
  mfaPending: boolean;
  setUser: (user: UserDto | null) => void;
  setMfaPending: (pending: boolean) => void;
  refreshUser: () => Promise<UserDto | null>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const [user, setUser] = useState<UserDto | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [mfaPending, setMfaPending] = useState<boolean>(false);

  const refreshUser = useCallback(async (): Promise<UserDto | null> => {
    try {
      const res = await authApi.me();
      setUser(res.user);
      setMfaPending(false);
      return res.user;
    } catch {
      setUser(null);
      return null;
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;

    async function bootstrapSession() {
      setIsLoading(true);
      try {
        const res = await authApi.me(controller.signal, {
          suppressUnauthorizedHandler: true,
        });
        if (active) {
          setUser(res.user);
          setMfaPending(false);
        }
      } catch (err) {
        if (active && !(err instanceof DOMException && err.name === 'AbortError')) {
          setUser(null);
        }
      } finally {
        if (active) {
          setIsLoading(false);
        }
      }
    }

    void bootstrapSession();

    return () => {
      active = false;
      controller.abort();
    };
  }, []);

  useEffect(() => {
    setOnUnauthorized(() => {
      setUser(null);
      setMfaPending(false);
      navigate('/login', { replace: true });
    });

    return () => {
      setOnUnauthorized(null);
    };
  }, [navigate]);

  const logout = useCallback(async () => {
    try {
      await authApi.logout();
    } finally {
      setUser(null);
      setMfaPending(false);
      navigate('/login', { replace: true });
    }
  }, [navigate]);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      isLoading,
      mfaPending,
      setUser,
      setMfaPending,
      refreshUser,
      logout,
    }),
    [user, isLoading, mfaPending, refreshUser, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return ctx;
}
