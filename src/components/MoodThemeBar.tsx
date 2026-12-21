import { Moon, Sun } from 'lucide-react';
import { useTheme } from '../contexts/ThemeContext';
import type { MoodTheme } from '../types/echo';

const MOODS: Array<{ id: MoodTheme; label: string; color: string }> = [
  { id: 'sakura', label: 'Sakura', color: '#ec4899' },
  { id: 'mint', label: 'Mint', color: '#34d399' },
  { id: 'peach', label: 'Peach', color: '#fb923c' },
  { id: 'lavender', label: 'Lavender', color: '#a78bfa' },
];

export function MoodThemeBar({ compact = false }: { compact?: boolean }) {
  const { mode, mood, toggleMode, setMood } = useTheme();

  return (
    <div className="inline-flex items-center gap-2 shrink-0">
      <div
        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border-2 border-[var(--echo-border)] bg-[var(--echo-card)] shadow-[2px_2px_0_var(--echo-shadow-color)]"
        role="group"
        aria-label="Color mood selector"
      >
        {!compact && (
          <span className="text-[10px] font-bold tracking-wider text-[var(--echo-text)] uppercase mr-0.5 select-none">
            Mood
          </span>
        )}
        {MOODS.map((m) => (
          <button
            key={m.id}
            type="button"
            title={`${m.label} mood`}
            aria-label={`Switch to ${m.label} mood`}
            aria-pressed={mood === m.id}
            onClick={() => setMood(m.id)}
            className={`w-4 h-4 rounded-full border-[1.8px] border-[var(--echo-border)] cursor-pointer transition-transform ${
              mood === m.id ? 'scale-125 ring-2 ring-[var(--echo-text)]/30' : 'hover:scale-110'
            }`}
            style={{ backgroundColor: m.color }}
          />
        ))}
      </div>
      <button
        type="button"
        onClick={toggleMode}
        aria-label={`Switch to ${mode === 'dark' ? 'light' : 'dark'} theme`}
        title={`Switch to ${mode === 'dark' ? 'light' : 'dark'} theme`}
        className="w-8 h-8 rounded-full border-2 border-[var(--echo-border)] bg-[var(--echo-card)] text-[var(--echo-text)] shadow-[2px_2px_0_var(--echo-shadow-color)] inline-flex items-center justify-center cursor-pointer hover:translate-y-[-1px] transition-transform"
      >
        {mode === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
      </button>
    </div>
  );
}

export function EchoBrandMark({ compact = false }: { compact?: boolean }) {
  return (
    <div className="inline-flex items-center gap-2.5 whitespace-nowrap shrink-0">
      <div className="w-8 h-8 rounded-xl border-2 border-[var(--echo-border)] bg-[var(--tint-blush)] shadow-[2px_2px_0_var(--echo-shadow-color)] flex items-center justify-center shrink-0">
        <svg viewBox="0 0 28 28" className="w-5 h-5" aria-hidden="true">
          <circle cx="14" cy="14" r="9" fill="var(--echo-accent)" stroke="var(--echo-border)" strokeWidth="2.2" />
          <path d="M9 14 H11.5 L13 10.5 L15 17.5 L16.5 14 H19" fill="none" stroke="#ffffff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </div>
      <div className="leading-none">
        <span className="font-display font-bold text-lg text-[var(--echo-text)] tracking-tight">Project Echo</span>
        {!compact && (
          <div className="text-[10px] text-[var(--echo-muted)] font-medium mt-0.5">self-healing platform</div>
        )}
      </div>
    </div>
  );
}
