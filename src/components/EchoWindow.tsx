import type { ReactNode } from 'react';

export type WindowTint = 'default' | 'mint' | 'butter' | 'sky' | 'blush' | 'lavender';

const TINT_STYLE: Record<WindowTint, string> = {
  default: 'bg-[var(--echo-card)]',
  mint: 'bg-[var(--tint-mint)]',
  butter: 'bg-[var(--tint-butter)]',
  sky: 'bg-[var(--tint-sky)]',
  blush: 'bg-[var(--tint-blush)]',
  lavender: 'bg-[var(--tint-lavender)]',
};

interface EchoWindowProps {
  title: string;
  subtitle?: string;
  icon?: ReactNode;
  tint?: WindowTint;
  headerRight?: ReactNode;
  className?: string;
  bodyClassName?: string;
  tilt?: 'none' | 'left' | 'right';
  children: ReactNode;
}

export function EchoWindow({
  title,
  subtitle,
  icon,
  tint = 'default',
  headerRight,
  className = '',
  bodyClassName = 'p-5',
  tilt = 'none',
  children,
}: EchoWindowProps) {
  const tiltCls =
    tilt === 'left'
      ? 'lg:-rotate-[0.9deg] hover:rotate-0'
      : tilt === 'right'
      ? 'lg:rotate-[0.9deg] hover:rotate-0'
      : '';

  return (
    <section className={`echo-window overflow-hidden ${TINT_STYLE[tint]} ${tiltCls} ${className}`}>
      <header className="flex items-center justify-between gap-3 px-4 py-2.5 border-b-[2px] border-[var(--echo-border)] bg-[var(--echo-card)]/70">
        <div className="flex items-center gap-2 min-w-0">
          {icon && <span className="text-[var(--echo-accent)] shrink-0">{icon}</span>}
          <h2 className="font-display font-semibold text-sm sm:text-[15px] text-[var(--echo-text)] truncate">
            {title}
          </h2>
          {subtitle && (
            <span className="hidden sm:inline text-xs text-[var(--echo-muted)] whitespace-nowrap shrink-0">
              · {subtitle}
            </span>
          )}
        </div>
        <div className="flex items-center gap-3 shrink-0">
          {headerRight}
          {/* Template signature 3-dot window chrome */}
          <div className="flex items-center gap-1.5" aria-hidden="true">
            <span className="w-2.5 h-2.5 rounded-full bg-[#fb7185] border-[1.5px] border-[var(--echo-border)]" />
            <span className="w-2.5 h-2.5 rounded-full bg-[#fbbf77] border-[1.5px] border-[var(--echo-border)]" />
            <span className="w-2.5 h-2.5 rounded-full bg-[#60a5fa] border-[1.5px] border-[var(--echo-border)]" />
          </div>
        </div>
      </header>
      <div className={bodyClassName}>{children}</div>
    </section>
  );
}
