interface ExchangeBadgeProps {
  exchange: string;
}

function ExchangeIcon({ exchange }: ExchangeBadgeProps) {
  if (exchange === 'BINANCE') {
    return (
      <svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14" fill="#F0B90B">
        <path d="M7 0.75 9.1 2.85 7 4.95 4.9 2.85zM2.85 4.9 4.95 7 2.85 9.1.75 7zM11.15 4.9 13.25 7l-2.1 2.1L9.05 7zM7 9.05l2.1 2.1-2.1 2.1-2.1-2.1zM7 5.1 8.9 7 7 8.9 5.1 7z" />
      </svg>
    );
  }

  if (exchange === 'MEXC') {
    return (
      <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16">
        <circle cx="8" cy="8" r="8" fill="#FFFFFF" />
        <path d="M3.8 11V6.1c0-1.1 1.4-1.6 2.1-.7L8 8l2.1-2.6c.7-.9 2.1-.4 2.1.7V11h-2V7.7L8 10.3 5.8 7.7V11z" fill="#2563EB" />
      </svg>
    );
  }

  return null;
}

export function ExchangeBadge({ exchange }: ExchangeBadgeProps) {
  const normalized = exchange.toUpperCase();

  return (
    <span
      title={exchange}
      className="inline-flex flex-shrink-0 items-center gap-1 whitespace-nowrap font-sans text-[10px] text-[var(--text-muted)]"
    >
      <ExchangeIcon exchange={normalized} />
      {exchange}
    </span>
  );
}
