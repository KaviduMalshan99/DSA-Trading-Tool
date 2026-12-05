import { useState, useRef, useEffect } from 'react';
import type { IChartApi } from 'lightweight-charts';
import { useMarketStore } from '../../store/marketStore';
import { useTimezoneStore, TIMEZONE_OPTIONS, zoneOffsetLabel } from '../../store/timezoneStore';

const RANGE_PRESETS = [
  { label: '1D', days: 1 },
  { label: '7D', days: 7 },
  { label: '1M', days: 30 },
  { label: '3M', days: 90 },
  { label: '6M', days: 180 },
  { label: 'YTD', days: null },
  { label: '1Y', days: 365 },
  { label: '5Y', days: 1825 },
  { label: 'ALL', days: null },
] as const;

function TimezonePicker() {
  const { timezone, setTimezone } = useTimezoneStore();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open]);

  const city = TIMEZONE_OPTIONS.find((o) => o.tz === timezone)?.label ?? timezone;

  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setOpen((v) => !v)}
        title="Chart timezone"
        className="flex items-center gap-1 hover:text-[var(--text-primary)] transition-colors focus:outline-none"
      >
        <span>{zoneOffsetLabel(timezone)} <span className="status-timezone-city">· {city}</span></span>
        <svg
          className={`w-3 h-3 transition-transform duration-150 ${open ? 'rotate-180' : ''}`}
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
          strokeWidth={2.5}
        >
          <path strokeLinecap="round" strokeLinejoin="round" d="M5 15l7-7 7 7" />
        </svg>
      </button>

      {open && (
        // Opens upward (status bar sits at the very bottom). z-[200] keeps it above
        // chart overlays/floating toolbars (≤100) but below modals (1000).
        <div className="absolute bottom-full right-0 mb-1 z-[200] rounded-md border border-[var(--border-color)] bg-[var(--bg-panel-alt)] shadow-2xl py-1 min-w-[170px]">
          {TIMEZONE_OPTIONS.map((opt) => {
            const active = opt.tz === timezone;
            return (
              <button
                key={opt.tz}
                onClick={() => { setTimezone(opt.tz); setOpen(false); }}
                className={`w-full flex items-center justify-between gap-3 py-1 pl-2.5 pr-3 text-xs text-left border-l-2 transition-colors ${
                  active
                    ? 'border-[var(--accent)] bg-[var(--accent)]/20 text-[var(--accent)]'
                    : 'border-transparent text-[var(--text-secondary)] hover:bg-[var(--accent)]/15 hover:text-[var(--text-primary)]'
                }`}
              >
                <span>{opt.label}</span>
                <span className="text-[var(--text-muted)]">{zoneOffsetLabel(opt.tz)}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function StatusBar({ chartRef }: { chartRef: React.RefObject<IChartApi | null> }) {
  const { activeSymbol, activeInterval, isLoading, candles } = useMarketStore();
  const [selectedRange, setSelectedRange] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    setSelectedRange(null);
  }, [activeSymbol, activeInterval]);

  const setRange = (label: string, days: number | null) => {
    const chart = chartRef.current;
    const lastCandle = candles[candles.length - 1];
    if (!chart || !lastCandle || candles.length === 0) return;

    let startTime: number | null = null;
    if (label === 'YTD') {
      const year = new Date(lastCandle.t).getUTCFullYear();
      startTime = Date.UTC(year, 0, 1);
    } else if (days !== null && label !== 'ALL') {
      startTime = lastCandle.t - days * 24 * 60 * 60 * 1000;
    }

    const targetTime = startTime;
    const firstIndex = targetTime === null
      ? 0
      : Math.max(0, candles.findIndex((candle) => candle.t >= targetTime));

    chart.timeScale().setVisibleLogicalRange({
      from: firstIndex,
      to: Math.max(firstIndex + 1, candles.length - 1 + 5),
    });
    setSelectedRange(label);
  };

  return (
    <footer className="app-statusbar flex items-center gap-3 px-4 py-1 bg-[var(--bg-panel)] border-t border-[var(--border-color)] text-xs text-[var(--text-muted)] select-none">
      <div className="status-range-buttons" role="group" aria-label="Visible chart range">
        {RANGE_PRESETS.map(({ label, days }) => (
          <button
            key={label}
            onClick={() => setRange(label, days)}
            disabled={candles.length === 0}
            aria-pressed={selectedRange === label}
            className={`status-range-button ${selectedRange === label ? 'is-active' : ''}`}
          >
            {label}
          </button>
        ))}
      </div>
      <span className={`status-connection ${isLoading ? 'is-loading' : ''}`} title={isLoading ? 'Loading market data' : 'Market data loaded'} />
      <span className="status-candle-count" title={`${candles.length} loaded candles`}>{candles.length.toLocaleString()} bars</span>
      <div className="statusbar-right">
        <TimezonePicker />
        <time className="status-clock" dateTime={new Date(now).toISOString()}>
          {new Date(now).toLocaleTimeString('en-GB', {
            timeZone: 'UTC',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            hour12: false,
          })} UTC
        </time>
      </div>
    </footer>
  );
}
