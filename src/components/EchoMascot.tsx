export type MascotMood = 'happy' | 'focus' | 'alert' | 'healing' | 'thinking';

interface EchoMascotProps {
  mood?: MascotMood;
  message?: string;
  size?: number;
}

export function EchoMascot({ mood = 'happy', message, size = 76 }: EchoMascotProps) {
  const faceColor =
    mood === 'alert'
      ? '#FB7185'
      : mood === 'healing'
      ? '#6EE7B7'
      : mood === 'thinking'
      ? '#A78BFA'
      : mood === 'focus'
      ? '#60A5FA'
      : '#F472B6';

  return (
    <div className="inline-flex items-start gap-3">
      <div className="relative shrink-0" style={{ width: size, height: size }}>
        <svg viewBox="0 0 96 96" className="w-full h-full drop-shadow-[2px_2px_0_var(--echo-shadow-color)]" aria-label="Echo companion mascot">
          {/* Tiny antenna */}
          <line x1="48" y1="16" x2="48" y2="6" stroke="var(--echo-border)" strokeWidth="4" strokeLinecap="round" />
          <circle cx="48" cy="7" r="5" fill="#FDE68A" stroke="var(--echo-border)" strokeWidth="3" />
          {/* Little ear pods */}
          <rect x="6" y="42" width="12" height="22" rx="6" fill="#DCEEFF" stroke="var(--echo-border)" strokeWidth="3.5" />
          <rect x="78" y="42" width="12" height="22" rx="6" fill="#DCEEFF" stroke="var(--echo-border)" strokeWidth="3.5" />
          {/* Round pastel orb body */}
          <circle cx="48" cy="52" r="34" fill={faceColor} stroke="var(--echo-border)" strokeWidth="4" />
          {/* Glossy highlight */}
          <ellipse cx="33" cy="34" rx="8" ry="4" transform="rotate(-22 33 34)" fill="rgba(255,255,255,0.6)" />
          {/* Screen visor */}
          <rect x="26" y="40" width="44" height="26" rx="12" fill="#FFFFFF" stroke="var(--echo-border)" strokeWidth="3.5" />
          {/* Eyes based on mood */}
          {mood === 'happy' && (
            <>
              <circle cx="39" cy="52" r="3.4" fill="#24243A" />
              <circle cx="57" cy="52" r="3.4" fill="#24243A" />
              <path d="M43 58 Q48 63 53 58" fill="none" stroke="#24243A" strokeWidth="2.8" strokeLinecap="round" />
            </>
          )}
          {mood === 'focus' && (
            <>
              <rect x="35" y="50" width="8" height="4" rx="2" fill="#24243A" />
              <rect x="53" y="50" width="8" height="4" rx="2" fill="#24243A" />
              <line x1="44" y1="59" x2="52" y2="59" stroke="#24243A" strokeWidth="2.6" strokeLinecap="round" />
            </>
          )}
          {mood === 'alert' && (
            <>
              <path d="M36 49 L42 54 M42 49 L36 54" stroke="#DC5A72" strokeWidth="2.8" strokeLinecap="round" />
              <path d="M54 49 L60 54 M60 49 L54 54" stroke="#DC5A72" strokeWidth="2.8" strokeLinecap="round" />
              <circle cx="48" cy="60" r="3" fill="#24243A" />
            </>
          )}
          {mood === 'healing' && (
            <>
              <path d="M35 53 Q39 48 43 53" fill="none" stroke="#239B78" strokeWidth="2.8" strokeLinecap="round" />
              <path d="M53 53 Q57 48 61 53" fill="none" stroke="#239B78" strokeWidth="2.8" strokeLinecap="round" />
              <path d="M43 58 Q48 63 53 58" fill="none" stroke="#239B78" strokeWidth="2.6" strokeLinecap="round" />
            </>
          )}
          {mood === 'thinking' && (
            <>
              <circle cx="39" cy="51" r="3.2" fill="#24243A" />
              <circle cx="57" cy="51" r="3.2" fill="#24243A" />
              <path d="M44 59 Q48 56 52 59" fill="none" stroke="#24243A" strokeWidth="2.5" strokeLinecap="round" />
            </>
          )}
          {/* Rosy cheeks */}
          <ellipse cx="31" cy="57" rx="3.2" ry="1.8" fill="rgba(244,114,182,0.55)" />
          <ellipse cx="65" cy="57" rx="3.2" ry="1.8" fill="rgba(244,114,182,0.55)" />
        </svg>
      </div>
      {message && (
        <div className="relative bg-[var(--echo-card)] border-2 border-[var(--echo-border)] rounded-2xl px-3.5 py-2 shadow-[3px_3px_0_var(--echo-shadow-color)] text-xs font-medium text-[var(--echo-text)] max-w-[230px] leading-snug">
          {message}
        </div>
      )}
    </div>
  );
}
