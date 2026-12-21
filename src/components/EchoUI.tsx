import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { AlertCircle, Info, X } from 'lucide-react';

interface EchoButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'mint' | 'danger' | 'ghost';
  size?: 'sm' | 'md' | 'lg';
}

export function EchoButton({
  variant = 'primary',
  size = 'md',
  className = '',
  children,
  ...props
}: EchoButtonProps) {
  const styles = {
    primary: 'bg-[var(--echo-accent)] text-[var(--echo-accent-text)]',
    secondary: 'bg-[var(--tint-sky)] text-[var(--echo-text)]',
    mint: 'bg-[var(--tint-mint)] text-[var(--echo-text)]',
    danger: 'bg-[#fb7185] text-[#24243a]',
    ghost: 'bg-[var(--echo-card)] text-[var(--echo-text)]',
  }[variant];

  const sizes = {
    sm: 'px-3 py-1.5 text-xs gap-1.5',
    md: 'px-4 py-2 text-sm gap-2',
    lg: 'px-6 py-2.5 text-base gap-2.5',
  }[size];

  return (
    <button
      {...props}
      className={`echo-btn inline-flex items-center justify-center font-semibold whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${styles} ${sizes} ${className}`}
    >
      {children}
    </button>
  );
}

interface PastelTileProps {
  label: string;
  value: string | number;
  subtext: string;
  tone: 'blush' | 'sky' | 'butter' | 'mint' | 'lavender';
  icon?: ReactNode;
}

export function PastelKpiTile({ label, value, subtext, tone, icon }: PastelTileProps) {
  const bg = {
    blush: 'bg-[var(--tint-blush)]',
    sky: 'bg-[var(--tint-sky)]',
    butter: 'bg-[var(--tint-butter)]',
    mint: 'bg-[var(--tint-mint)]',
    lavender: 'bg-[var(--tint-lavender)]',
  }[tone];

  return (
    <div className={`echo-window-sm p-3.5 ${bg} flex flex-col justify-between min-h-[108px]`}>
      <div className="flex items-center justify-between gap-2 text-[11px] font-semibold uppercase tracking-wide text-[var(--echo-muted)]">
        <span className="truncate">{label}</span>
        {icon && <span className="text-[var(--echo-text)]/70 shrink-0">{icon}</span>}
      </div>
      <div className="font-display font-bold text-2xl sm:text-[26px] text-[var(--echo-text)] tabular-nums leading-tight my-1">
        {value}
      </div>
      <div className="text-[11px] text-[var(--echo-muted)] truncate">{subtext}</div>
    </div>
  );
}

export function SegmentedMeter({
  label,
  valuePct,
  rightText,
  tone = 'accent',
}: {
  label: string;
  valuePct: number;
  rightText?: string;
  tone?: 'accent' | 'mint' | 'warning' | 'critical';
}) {
  const clamped = Math.max(0, Math.min(100, Math.round(valuePct)));
  const fillColor =
    tone === 'mint'
      ? '#6ee7b7'
      : tone === 'warning'
      ? '#fbbf77'
      : tone === 'critical'
      ? '#fb7185'
      : 'var(--echo-accent)';

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-xs font-semibold">
        <span className="text-[var(--echo-text)] uppercase tracking-wide">{label}</span>
        <span className="font-mono tabular-nums text-[var(--echo-muted)]">{rightText ?? `${clamped}%`}</span>
      </div>
      <div className="h-5 rounded-full border-2 border-[var(--echo-border)] bg-[var(--echo-card)] overflow-hidden p-[2px]">
        <div
          className="h-full rounded-full transition-transform duration-300 origin-left"
          style={{
            width: `${Math.max(4, clamped)}%`,
            backgroundColor: fillColor,
          }}
        />
      </div>
    </div>
  );
}

export function SeverityText({ severity }: { severity: string }) {
  const map: Record<string, string> = {
    critical: 'text-[#dc5a72] dark:text-[#fb7185] font-semibold',
    high: 'text-[#d97706] dark:text-[#fbbf77] font-semibold',
    medium: 'text-[#438deb] dark:text-[#60a5fa] font-semibold',
    low: 'text-[#239b78] dark:text-[#6ee7b7] font-semibold',
  };
  return <span className={`capitalize text-xs ${map[severity] || 'text-[var(--echo-muted)]'}`}>{severity}</span>;
}

export function SourceBanner({
  tone = 'info',
  title,
  detail,
}: {
  tone?: 'info' | 'warning';
  title: string;
  detail: string;
}) {
  return (
    <div
      className={`flex items-start gap-2.5 px-3.5 py-2.5 rounded-xl border-2 border-[var(--echo-border)] text-xs ${
        tone === 'warning' ? 'bg-[var(--tint-butter)]' : 'bg-[var(--tint-sky)]'
      } text-[var(--echo-text)]`}
    >
      {tone === 'warning' ? (
        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-[#d98b36] dark:text-[#fbbf77]" />
      ) : (
        <Info className="w-4 h-4 shrink-0 mt-0.5 text-[#438deb] dark:text-[#60a5fa]" />
      )}
      <div className="min-w-0">
        <span className="font-semibold">{title}: </span>
        <span className="text-[var(--echo-text)]/85">{detail}</span>
      </div>
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="text-center py-10 px-4 border-2 border-dashed border-[var(--echo-border-soft)] rounded-2xl bg-[var(--echo-card)]/60">
      <h3 className="font-display font-semibold text-base text-[var(--echo-text)]">{title}</h3>
      <p className="text-xs text-[var(--echo-muted)] mt-1 max-w-md mx-auto">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function EchoModal({
  open,
  title,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45 backdrop-blur-[2px]" role="dialog" aria-modal="true">
      <div className="echo-window w-full max-w-lg max-h-[88vh] overflow-y-auto bg-[var(--echo-card)]">
        <div className="flex items-center justify-between px-4 py-3 border-b-2 border-[var(--echo-border)] bg-[var(--tint-lavender)]">
          <h3 className="font-display font-semibold text-base text-[var(--echo-text)]">{title}</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="w-7 h-7 rounded-full border-2 border-[var(--echo-border)] bg-[var(--echo-card)] flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-5">{children}</div>
      </div>
    </div>
  );
}
