import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api } from '../services/api';
import type { PublicUser } from '../types/echo';

interface AuthContextValue {
  user: PublicUser | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<PublicUser>;
  loginDemo: () => Promise<PublicUser>;
  register: (payload: { name: string; email: string; password: string; team?: string }) => Promise<PublicUser>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<PublicUser | null>(null);
  const [loading, setLoading] = useState(true);

  const refreshUser = useCallback(async () => {
    try {
      const res = await api.get<{ user: PublicUser | null }>('/auth/me');
      if (!res.data.user) {
        try {
          localStorage.removeItem('echo_token');
        } catch {
          // ignore
        }
      }
      setUser(res.data.user);
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshUser();
  }, [refreshUser]);

  const storeToken = (token?: string) => {
    if (!token) return;
    try {
      localStorage.setItem('echo_token', token);
    } catch {
      // ignore
    }
  };

  const login = async (email: string, password: string) => {
    const res = await api.post<{ user: PublicUser; token: string }>('/auth/login', { email, password });
    storeToken(res.data.token);
    setUser(res.data.user);
    return res.data.user;
  };

  const loginDemo = async () => {
    const res = await api.post<{ user: PublicUser; token: string }>('/auth/demo');
    storeToken(res.data.token);
    setUser(res.data.user);
    return res.data.user;
  };

  const register = async (payload: { name: string; email: string; password: string; team?: string }) => {
    const res = await api.post<{ user: PublicUser; token: string }>('/auth/register', payload);
    storeToken(res.data.token);
    setUser(res.data.user);
    return res.data.user;
  };

  const logout = async () => {
    try {
      await api.post('/auth/logout');
    } catch {
      // continue clearing local session
    }
    try {
      localStorage.removeItem('echo_token');
    } catch {
      // ignore
    }
    setUser(null);
  };

  return (
    <AuthContext.Provider value={{ user, loading, login, loginDemo, register, logout, refreshUser }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
