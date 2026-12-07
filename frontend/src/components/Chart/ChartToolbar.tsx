import { useChartStore, type ChartType } from '../../store/chartStore';
import { useMarketStore, ALL_INTERVALS } from '../../store/marketStore';
import { TimeframeDropdown } from '../UI/TimeframeDropdown';
import { IndicatorsDropdown, INDICATOR_ITEMS } from '../UI/IndicatorsDropdown';
import { useIndicatorStore } from '../../store/indicatorStore';
import { ReplayControls } from './ReplayControls';
import { CoinIcon } from '../UI/CoinIcon';
import { getExchange } from '../../utils/exchange';
import { supportsInterval, visibleSymbol } from '../../utils/symbol';

function CandlesIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" fill="none">
      <line x1="7" y1="3" x2="7" y2="21" />
      <rect x="4" y="7" width="6" height="9" rx="1" fill="currentColor" />
      <line x1="17" y1="3" x2="17" y2="21" />
      <rect x="14" y="10" width="6" height="7" rx="1" />
    </svg>
  );
}

function LineIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="3 17 9 11 13 14 21 6" />
    </svg>
  );
}

function FootprintIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.5" fill="none">
      <path d="M3 5h7v4H3zM14 5h7v4h-7zM3 10h7v4H3zM14 10h7v4h-7zM3 15h7v4H3zM14 15h7v4h-7z" />
      <path d="M11 3v18" />
    </svg>
  );
}

const CHART_TYPES: { key: ChartType; label: string; Icon: () => JSX.Element }[] = [
  { key: 'candle', label: 'Candlesticks', Icon: CandlesIcon },
  { key: 'line',   label: 'Line',         Icon: LineIcon    },
  { key: 'footprint', label: 'Footprint', Icon: FootprintIcon },
];

function ChartTypeToggle() {
  const chartType    = useChartStore((s) => s.chartType);
  const setChartType = useChartStore((s) => s.setChartType);

  return (
    <div className="flex items-center rounded border border-[var(--border-color)] overflow-hidden">
      {CHART_TYPES.map(({ key, label, Icon }) => (
        <button
          key={key}
          onClick={() => setChartType(key)}
          title={label}
          aria-pressed={chartType === key}
          className={`w-7 h-6 flex items-center justify-center transition-colors ${
            chartType === key
              ? 'bg-[var(--accent)] text-[var(--accent-foreground)]'
              : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
          }`}
        >
          <Icon />
        </button>
      ))}
    </div>
  );
}

function VolumeToggle() {
  const volumeVisible = useChartStore((s) => s.volumeVisible);
  const setVolumeVisible = useChartStore((s) => s.setVolumeVisible);
  const label = volumeVisible ? 'Hide volume bars' : 'Show volume bars';

  return (
    <button
      onClick={() => setVolumeVisible(!volumeVisible)}
      title={label}
      aria-label={label}
      aria-pressed={volumeVisible}
      className={`px-2 h-6 rounded text-xs font-medium transition-colors ${
        volumeVisible
          ? 'bg-[var(--accent)] text-[var(--accent-foreground)]'
          : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
      }`}
    >
      Vol
    </button>
  );
}

// Quick-access pills for the intervals starred in the Timeframe dropdown,
// ordered by duration (ALL_INTERVALS) rather than the order they were starred.
function FavoriteIntervalButtons() {
  const favoriteIntervals = useMarketStore((s) => s.favoriteIntervals);
  const activeInterval    = useMarketStore((s) => s.activeInterval);
  const activeSymbol      = useMarketStore((s) => s.activeSymbol);
  const setActiveInterval = useMarketStore((s) => s.setActiveInterval);

  if (favoriteIntervals.length === 0) return null;
  const sorted = ALL_INTERVALS.filter((iv) => favoriteIntervals.includes(iv) && supportsInterval(activeSymbol, iv));

  return (
    <div className="flex items-center gap-0.5">
      {sorted.map((iv) => (
        <button
          key={iv}
          onClick={() => setActiveInterval(iv)}
          aria-pressed={activeInterval === iv}
          className={`px-2 py-0.5 rounded text-xs font-medium transition-colors ${
            activeInterval === iv
              ? 'bg-[var(--accent)] text-[var(--accent-foreground)]'
              : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
          }`}
        >
          {iv}
        </button>
      ))}
    </div>
  );
}

// Quick-access pills for the indicators starred in the Indicators dropdown,
// in menu order (INDICATOR_ITEMS). Each pill does exactly what its menu row
// does: overlays toggle independently, panel pills swap the single sub-panel.
function FavoriteIndicatorButtons() {
  const favoriteIndicators = useIndicatorStore((s) => s.favoriteIndicators);
  const activeIndicators   = useIndicatorStore((s) => s.activeIndicators);
  const activeSubPanel     = useIndicatorStore((s) => s.activeSubPanel);
  const toggleIndicator    = useIndicatorStore((s) => s.toggleIndicator);
  const toggleSubPanel     = useIndicatorStore((s) => s.toggleSubPanel);

  if (favoriteIndicators.length === 0) return null;
  const sorted = INDICATOR_ITEMS.filter((item) => favoriteIndicators.includes(item.key));

  return (
    <div className="flex items-center gap-0.5">
      {sorted.map((item) => {
        const active = item.kind === 'panel'
          ? activeSubPanel === item.key
          : activeIndicators.has(item.key);
        return (
          <button
            key={item.key}
            onClick={() => (item.kind === 'panel' ? toggleSubPanel(item.key) : toggleIndicator(item.key))}
            aria-pressed={active}
            title={item.label}
            className={`px-2 py-0.5 rounded text-xs font-medium transition-colors ${
              active
                ? 'bg-[var(--accent)] text-[var(--accent-foreground)]'
                : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
            }`}
          >
            {item.short}
          </button>
        );
      })}
    </div>
  );
}

export function ChartToolbar({ onOpenWatchlist }: { onOpenWatchlist: () => void }) {
  const activeSymbol = useMarketStore((s) => s.activeSymbol);
  const exchange = getExchange(activeSymbol);

  return (
    <div className="chart-toolbar flex flex-wrap items-center gap-2 px-3 py-1.5 bg-[var(--bg-panel)] border-b border-[var(--border-color)]">
      <button
        onClick={onOpenWatchlist}
        title="Choose symbol"
        aria-label={`Choose symbol, current ${activeSymbol}`}
        className="chart-toolbar-symbol flex items-center gap-2 px-2 py-1 rounded text-sm font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
      >
        <CoinIcon symbol={activeSymbol} size={19} />
        <span>{visibleSymbol(activeSymbol)}</span>
        {exchange && <span className="text-[10px] font-normal text-[var(--text-muted)]">{exchange}</span>}
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M12 5v14M5 12h14" />
        </svg>
      </button>
      <span className="chart-toolbar-divider" aria-hidden="true" />
      <div className="chart-toolbar-timeframe"><TimeframeDropdown /></div>
      <div className="chart-toolbar-favorite-intervals"><FavoriteIntervalButtons /></div>
      <div className="chart-toolbar-type"><ChartTypeToggle /></div>
      <VolumeToggle />
      <div className="chart-toolbar-indicators"><IndicatorsDropdown /></div>
      <div className="chart-toolbar-favorite-indicators"><FavoriteIndicatorButtons /></div>

      <ReplayControls />
    </div>
  );
}
