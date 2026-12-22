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
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-gold-dim/40 bg-gradient-to-b from-stone-elevated/85 to-stone-elevated/45 px-5 py-3.5">
          <div>
            {title && (
              <h2 className="flex items-center gap-2 text-base font-semibold tracking-wider text-gold-bright uppercase">
                <span
                  className="inline-block h-1.5 w-1.5 rotate-45 bg-gold shadow-[0_0_6px_rgba(224,189,111,0.65)]"
                  aria-hidden="true"
                />
                <span>{title}</span>
              </h2>
            )}
            {subtitle && <p className="mt-0.5 pl-3.5 text-xs text-ash">{subtitle}</p>}
          </div>
          {headerRight && <div className="flex items-center gap-2">{headerRight}</div>}
        </header>
      )}
      <div className="p-5">{children}</div>
    </section>
  );
}
