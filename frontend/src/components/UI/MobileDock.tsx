import { useState } from 'react';
import { TimeframeDropdown } from './TimeframeDropdown';
import { useMarketStore } from '../../store/marketStore';
import { useChartStore, type ChartType } from '../../store/chartStore';
import { useIndicatorStore, type IndicatorKey } from '../../store/indicatorStore';
import {
  ACTION_TOOLS,
  ANNOTATION_TOOLS,
  CURSOR_MODES,
  CYCLES_TOOLS,
  FIB_TOOLS,
  GANN_TOOLS,
  PATTERN_TOOLS,
  POSITION_RANGE_TOOLS,
  SHAPE_TOOLS,
  TREND_TOOLS,
  useDrawingTools,
  type DrawingTool,
} from '../../store/drawingStore';
import { useActivePaneToolAllowed } from '../../store/drawingPanes';
import { visibleSymbol } from '../../utils/symbol';

type SheetPage = 'home' | 'indicators' | 'drawings';

const INDICATORS: { key: IndicatorKey; label: string; kind: 'overlay' | 'panel' }[] = [
  { key: 'ema', label: 'EMA', kind: 'overlay' },
  { key: 'bollinger', label: 'Bollinger Bands', kind: 'overlay' },
  { key: 'rsi', label: 'RSI', kind: 'panel' },
  { key: 'stochRsi', label: 'Stochastic RSI', kind: 'panel' },
  { key: 'macd', label: 'MACD', kind: 'panel' },
];

const DRAWING_GROUPS: { label: string; tools: readonly DrawingTool[] }[] = [
  { label: 'Cursor', tools: CURSOR_MODES },
  { label: 'Lines', tools: TREND_TOOLS },
  { label: 'Shapes', tools: SHAPE_TOOLS },
  { label: 'Annotations', tools: ANNOTATION_TOOLS },
  { label: 'Positions & measurement', tools: POSITION_RANGE_TOOLS },
  { label: 'Fibonacci', tools: FIB_TOOLS },
  { label: 'Gann', tools: GANN_TOOLS },
  { label: 'Patterns', tools: PATTERN_TOOLS },
  { label: 'Cycles', tools: CYCLES_TOOLS },
  { label: 'Actions', tools: ACTION_TOOLS },
];

function displayToolName(tool: DrawingTool): string {
  const specialNames: Partial<Record<DrawingTool, string>> = {
    trendline: 'Trend line',
    hline: 'Horizontal line',
    hray: 'Horizontal ray',
    vline: 'Vertical line',
    crossline: 'Cross line',
    fibExtension: 'Fib extension',
    trendFibExtension: 'Trend-based fib extension',
    fibTimeZone: 'Fib time zone',
    fibSpeedFan: 'Fib speed fan',
    fibSpeedArcs: 'Fib speed arcs',
    fibWedge: 'Fib wedge',
    gannFan: 'Gann fan',
    gannBox: 'Gann box',
    gannSquare: 'Gann square',
    longPosition: 'Long position',
    shortPosition: 'Short position',
    anchoredVwap: 'Anchored VWAP',
    priceRange: 'Price range',
    dateRange: 'Date range',
    datePriceRange: 'Date and price range',
    positionForecast: 'Position forecast',
    barsPattern: 'Bars pattern',
    ghostFeed: 'Ghost feed',
    arrowMarkUp: 'Arrow mark up',
    arrowMarkDown: 'Arrow mark down',
    arrowTool: 'Arrow',
    arrowMarker: 'Arrow marker',
    zoomIn: 'Zoom in',
    timeCycles: 'Time cycles',
    cyclicLines: 'Cyclic lines',
    sineLine: 'Sine line',
    priceNote: 'Price note',
    priceLabel: 'Price label',
    flagMark: 'Flag mark',
    headShoulders: 'Head and shoulders',
    threeDrives: 'Three drives',
    infoLine: 'Info line',
    trendAngle: 'Trend angle',
    flatChannel: 'Flat channel',
    disjointChannel: 'Disjoint channel',
    rotatedRectangle: 'Rotated rectangle',
    doubleCurve: 'Double curve',
  };
  return specialNames[tool] ?? tool.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (value) => value.toUpperCase());
}

function AddIcon() {
  return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>;
}

function MoreIcon() {
  return <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1" /><circle cx="12" cy="12" r="1" /><circle cx="19" cy="12" r="1" /></svg>;
}

function ChartTypeIcon({ type }: { type: ChartType }) {
  if (type === 'line') {
    return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m3 17 6-6 4 3 8-8" /></svg>;
  }
  if (type === 'footprint') {
    return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 5h7v4H3zm11 0h7v4h-7zM3 10h7v4H3zm11 0h7v4h-7zM3 15h7v4H3zm11 0h7v4h-7zM11 3v18" /></svg>;
  }
  return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 3v18m10-18v18M4 8h6v8H4zm10 3h6v7h-6z" /></svg>;
}

interface MobileDockProps {
  onToggleWatchlist: () => void;
}

export function MobileDock({ onToggleWatchlist }: MobileDockProps) {
  const [sheetPage, setSheetPage] = useState<SheetPage | null>(null);
  const activeSymbol = useMarketStore((state) => state.activeSymbol);
  const chartType = useChartStore((state) => state.chartType);
  const setChartType = useChartStore((state) => state.setChartType);
  const volumeVisible = useChartStore((state) => state.volumeVisible);
  const setVolumeVisible = useChartStore((state) => state.setVolumeVisible);
  const activeIndicators = useIndicatorStore((state) => state.activeIndicators);
  const activeSubPanel = useIndicatorStore((state) => state.activeSubPanel);
  const toggleIndicator = useIndicatorStore((state) => state.toggleIndicator);
  const toggleSubPanel = useIndicatorStore((state) => state.toggleSubPanel);
  const activeTool = useDrawingTools((state) => state.activeTool);
  const setTool = useDrawingTools((state) => state.setTool);
  const toolAllowed = useActivePaneToolAllowed();

  const selectIndicator = (key: IndicatorKey, kind: 'overlay' | 'panel') => {
    if (kind === 'panel') toggleSubPanel(key as 'rsi' | 'macd' | 'stochRsi');
    else toggleIndicator(key as 'ema' | 'bollinger');
  };

  return (
    <>
      <nav className="mobile-dock" aria-label="Mobile chart controls">
        <div className="mobile-dock-symbol" title={`${visibleSymbol(activeSymbol)} · ${activeSymbol.startsWith('MEXC:') ? 'MEXC' : 'BINANCE'}`}>
          <strong>{visibleSymbol(activeSymbol)}</strong>
          {activeSymbol.startsWith('MEXC:') && <span>MEXC</span>}
          <div className="mobile-dock-timeframe"><TimeframeDropdown /></div>
        </div>
        <button
          className="mobile-dock-icon"
          onClick={() => setChartType(chartType === 'candle' ? 'line' : chartType === 'line' ? 'footprint' : 'candle')}
          title={`Chart type: ${chartType}. Tap to switch.`}
          aria-label={`Switch chart type from ${chartType}`}
        >
          <ChartTypeIcon type={chartType} />
        </button>
        <button
          className={`mobile-dock-icon ${volumeVisible ? 'is-active' : ''}`}
          onClick={() => setVolumeVisible(!volumeVisible)}
          title={volumeVisible ? 'Hide volume bars' : 'Show volume bars'}
          aria-label={volumeVisible ? 'Hide volume bars' : 'Show volume bars'}
          aria-pressed={volumeVisible}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 19h16M6 17v-5m4 5V7m4 10v-8m4 8V4" /></svg>
        </button>
        <button className={`mobile-dock-icon ${sheetPage ? 'is-active' : ''}`} onClick={() => setSheetPage('home')} title="Add to chart" aria-label="Add to chart">
          <AddIcon />
        </button>
        <button className="mobile-dock-icon" onClick={onToggleWatchlist} title="Watchlist and more" aria-label="Watchlist and more">
          <MoreIcon />
        </button>
      </nav>

      {sheetPage && (
        <>
          <button className="mobile-sheet-backdrop" onClick={() => setSheetPage(null)} aria-label="Close Add to chart" />
          <section className="mobile-add-sheet" aria-label="Add to chart">
            <div className="mobile-sheet-handle" />
            <header className="mobile-sheet-header">
              {sheetPage !== 'home' && (
                <button onClick={() => setSheetPage('home')} aria-label="Back to Add to chart">‹</button>
              )}
              <h2>{sheetPage === 'home' ? 'Add to chart' : sheetPage === 'indicators' ? 'Indicators' : 'Drawings'}</h2>
              <button onClick={() => setSheetPage(null)} aria-label="Close Add to chart">×</button>
            </header>

            {sheetPage === 'home' && (
              <div className="mobile-sheet-tiles">
                <button onClick={() => setSheetPage('indicators')}>
                  <span className="mobile-tile-icon">⌁</span>
                  <strong>Indicators</strong>
                  <small>Overlays and strategies</small>
                </button>
                <button onClick={() => setSheetPage('drawings')}>
                  <span className="mobile-tile-icon">／</span>
                  <strong>Drawings</strong>
                  <small>Lines, shapes and text</small>
                </button>
              </div>
            )}

            {sheetPage === 'indicators' && (
              <div className="mobile-sheet-options">
                {INDICATORS.map(({ key, label, kind }) => {
                  const active = kind === 'panel' ? activeSubPanel === key : activeIndicators.has(key as 'ema' | 'bollinger');
                  return (
                    <button key={key} aria-pressed={active} onClick={() => selectIndicator(key, kind)}>
                      <span>{label}</span>
                      <span className="mobile-option-state">{active ? 'On' : 'Add'}</span>
                    </button>
                  );
                })}
              </div>
            )}

            {sheetPage === 'drawings' && (
              <div className="mobile-sheet-groups">
                {DRAWING_GROUPS.map(({ label, tools }) => (
                  <details key={label}>
                    <summary>{label}<span>{tools.length}</span></summary>
                    <div className="mobile-tool-grid">
                      {tools.map((tool) => {
                        const allowed = toolAllowed(tool);
                        return (
                          <button
                            key={tool}
                            disabled={!allowed}
                            aria-pressed={activeTool === tool}
                            title={allowed ? displayToolName(tool) : 'This tool is not available in the active pane'}
                            onClick={() => { setTool(tool); setSheetPage(null); }}
                          >
                            {displayToolName(tool)}
                          </button>
                        );
                      })}
                    </div>
                  </details>
                ))}
              </div>
            )}
          </section>
        </>
      )}

    </>
  );
}