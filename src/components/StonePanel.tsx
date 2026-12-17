import type { ReactNode } from 'react';

export interface StonePanelProps {
  title?: string;
  subtitle?: string;
  headerRight?: ReactNode;
  children: ReactNode;
  className?: string;
}

export function StonePanel({
  title,
  subtitle,
  headerRight,
  children,
  className = '',
}: StonePanelProps) {
  return (
    <section className={`stone-panel rounded-md ${className}`.trim()}>
      {(title || headerRight) && (
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-gold-dim/35 bg-stone-elevated/60 px-5 py-3.5">
          <div>
            {title && (
              <h2 className="text-base font-semibold tracking-wider text-gold-bright uppercase">
                {title}
              </h2>
            )}
            {subtitle && <p className="mt-0.5 text-xs text-ash">{subtitle}</p>}
          </div>
          {headerRight && <div className="flex items-center gap-2">{headerRight}</div>}
        </header>
      )}
      <div className="p-5">{children}</div>
    </section>
  );
}
