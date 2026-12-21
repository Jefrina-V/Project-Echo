import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import type { ColorMode, MoodTheme } from '../types/echo';

interface ThemeContextValue {
  mode: ColorMode;
  mood: MoodTheme;
  toggleMode: () => void;
  setMode: (m: ColorMode) => void;
  setMood: (mood: MoodTheme) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<ColorMode>(() => {
    try {
      const saved = localStorage.getItem('echo_theme_mode');
      return saved === 'dark' ? 'dark' : 'light';
    } catch {
      return 'light';
    }
  });

  const [mood, setMoodState] = useState<MoodTheme>(() => {
    try {
      const saved = localStorage.getItem('echo_theme_mood') as MoodTheme | null;
      if (saved && ['sakura', 'mint', 'peach', 'lavender'].includes(saved)) return saved;
    } catch {
      // ignore
    }
    return 'sakura';
  });

  useEffect(() => {
    const root = document.documentElement;
    if (mode === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    root.setAttribute('data-mood', mood);
    try {
      localStorage.setItem('echo_theme_mode', mode);
      localStorage.setItem('echo_theme_mood', mood);
    } catch {
      // ignore
    }
  }, [mode, mood]);

  const setMode = (m: ColorMode) => setModeState(m);
  const toggleMode = () => setModeState((prev) => (prev === 'dark' ? 'light' : 'dark'));
  const setMood = (next: MoodTheme) => setMoodState(next);

  return (
    <ThemeContext.Provider value={{ mode, mood, toggleMode, setMode, setMood }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used inside ThemeProvider');
  return ctx;
}
