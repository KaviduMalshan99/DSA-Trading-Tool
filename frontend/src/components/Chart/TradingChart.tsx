import { useEffect, useRef, useState } from 'react';
import { createChart, PriceScaleMode, type IChartApi, type ISeriesApi } from 'lightweight-charts';
import { useMarketStore } from '../../store/marketStore';
import { useChartStore } from '../../store/chartStore';
import { useReplayStore } from '../../store/replayStore';
import { useCandleStyleStore, type CandleStyle } from '../../store/candleStyleStore';
import { useThemeStore, type Theme } from '../../store/themeStore';
import { useChartSync } from '../../hooks/useChartSync';
import { setSeriesData, toVolumeBar, updateSeriesBar } from '../../utils/chartSeriesFeed';
import { decimalsForPrice, formatPrice } from '../../utils/priceFormat';
import { usePerpTick, visibleSymbol } from '../../utils/symbol';
import type { Candle } from '../../types/market';
import { CoinIcon } from '../UI/CoinIcon';
import { getExchange } from '../../utils/exchange';
import { FootprintCanvas } from './FootprintCanvas';

function chartThemeOptions(theme: Theme) {
  const grid = theme === 'dark' ? '#161b22' : '#e0e3eb';
  const text = theme === 'dark' ? '#c9d1d9' : '#4b5563';
  const border = theme === 'dark' ? '#21262d' : '#d1d4dc';
  const crosshair = theme === 'dark' ? '#ffffff' : '#131722';
  const crosshairLabelBg = theme === 'dark' ? '#303030' : '#e5e5e5';
  return {
    layout: {
      background: { color: 'transparent' },
      textColor: text,
    },
    grid: {
      vertLines: { color: grid },
      horzLines: { color: grid },
    },
    crosshair: {
      vertLine: { color: crosshair, labelBackgroundColor: crosshairLabelBg },
      horzLine: { color: crosshair, labelBackgroundColor: crosshairLabelBg },
    },
    rightPriceScale: { borderColor: border },
    timeScale: { borderColor: border },
  };
}

function lineSeriesColor(theme: Theme) {
  return theme === 'dark' ? '#ffffff' : '#131722';
}

function currentVolumeColors() {
  const { upColor, downColor } = useCandleStyleStore.getState();
  return { up: upColor, down: downColor };
}

const WS_BASE = import.meta.env.VITE_WS_URL ?? 'ws://localhost:8000';

const TRANSPARENT = 'rgba(0,0,0,0)';

// Candlestick options for the current chart mode. The candle series is never
// set visible:false (it must stay in autoscale and keep priceToCoordinate
// working for every overlay) — it's made transparent instead. Line mode hides
// body/borders/wicks and uses a custom axis label for its live price.
function candleSeriesOptions(style: CandleStyle, line: boolean, footprint: boolean) {
  const hideBody = line || footprint || !style.bodyVisible;
  return {
    upColor:          hideBody ? TRANSPARENT : style.upColor,
    downColor:        hideBody ? TRANSPARENT : style.downColor,
    borderVisible:    line || footprint ? false : style.bordersVisible,
    borderUpColor:    style.borderUpColor,
    borderDownColor:  style.borderDownColor,
    wickVisible:      line ? false : style.wickVisible,
    wickUpColor:      style.wickUpColor,
    wickDownColor:    style.wickDownColor,
    lastValueVisible: !line && !footprint,
    priceLineVisible: !line && !footprint,
  };
}

interface TradingChartProps {
  /** Lifted ref so ChartContainer can share it with sibling panels for time-scale sync. */
  sharedChartRef?: React.MutableRefObject<IChartApi | null>;
  /** Lifted ref so overlays and drawings can call priceToCoordinate on the candlestick series. */
  sharedSeriesRef?: React.MutableRefObject<ISeriesApi<'Candlestick'> | null>;
  sharedVolumeSeriesRef?: React.MutableRefObject<ISeriesApi<'Histogram'> | null>;
  /** Lifted ref to the additive close-price line series (shown in 'line' chart mode). */
  sharedLineSeriesRef?: React.MutableRefObject<ISeriesApi<'Line'> | null>;
}

type CandleReadout = Pick<Candle, 'o' | 'h' | 'l' | 'c' | 'v'>;

export function TradingChart({ sharedChartRef, sharedSeriesRef, sharedVolumeSeriesRef, sharedLineSeriesRef }: TradingChartProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const lineSeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const volumeSeriesRef = useRef<ISeriesApi<'Histogram'> | null>(null);
  const [currentPrice, setCurrentPrice] = useState<number | null>(null);
  const [hoveredCandle, setHoveredCandle] = useState<CandleReadout | null>(null);
  const [connected, setConnected] = useState(false);
  const [chartReady, setChartReady] = useState(false);

  // Scroll-back pagination state — refs so the logical-range-change listener
  // (subscribed once, on chart mount) always sees the latest values without
  // having to be re-subscribed on every symbol/interval/WS reconnect.
  const wsRef = useRef<WebSocket | null>(null);
  const oldestTimeRef = useRef<number | null>(null);
  const loadingMoreRef = useRef(false);
  const reachedStartRef = useRef(false);

  // Tracks the precision last applied to the series' priceFormat so the
  // right-axis/crosshair labels size to the symbol's own price (BTC ~2
  // decimals, PEPE ~8) instead of lightweight-charts' fixed 2-decimal
  // default, without calling applyOptions on every single tick.
  const appliedDecimalsRef = useRef<string | null>(null);

  const { activeSymbol, activeInterval, candles, setCandles, appendCandle, prependCandles } = useMarketStore();
  const { onRangeChange, onCrosshairMove } = useChartSync();
  const chartType = useChartStore((s) => s.chartType);
  const volumeVisible = useChartStore((s) => s.volumeVisible);
  const logScale = useChartStore((s) => s.logScale);
  const candleStyle = useCandleStyleStore();
  const theme = useThemeStore((s) => s.theme);
  const replayActive = useReplayStore((s) => s.isActive);
  const replayCursorTime = useReplayStore((s) => s.cursorTime);
  // Perpetuals display at their tick's decimals (BTCUSDT.P → 0.1); null for spot.
  const perpTick = usePerpTick(activeSymbol);
  const fallbackCandle = replayActive && replayCursorTime != null
    ? candles.find((candle) => candle.t === replayCursorTime) ?? candles.at(-1)
    : candles.at(-1);
  const displayCandle = hoveredCandle ?? fallbackCandle;
  const displayPrice = hoveredCandle?.c ?? currentPrice;
  const formatSymbolPrice = (price: number) => (
    perpTick ? formatPrice(price, perpTick.decimals) : formatPrice(price)
  );

  // While in replay, pin the legend price to the cursor bar's close instead
  // of whatever the live feed is doing in the background.
  useEffect(() => {
    if (!replayActive || replayCursorTime == null) return;
    const bar = useMarketStore.getState().candles.find((c) => c.t === replayCursorTime);
    if (bar) setCurrentPrice(bar.c);
  }, [replayActive, replayCursorTime]);

  // Size the right-axis/crosshair price labels to this symbol's own price
  // (BTC ~2 decimals, PEPE ~8) instead of the charting library's fixed
  // 2-decimal default, which rounds sub-cent coins to "0.00".
  useEffect(() => {
    if (currentPrice === null || !seriesRef.current) return;
    const decimals = perpTick ? perpTick.decimals : decimalsForPrice(currentPrice);
    const minMove = perpTick ? perpTick.minMove : Math.pow(10, -decimals);
    const key = `${decimals}:${minMove}`;
    if (key === appliedDecimalsRef.current) return;
    appliedDecimalsRef.current = key;
    seriesRef.current.applyOptions({
      priceFormat: { type: 'price', precision: decimals, minMove },
    });
  }, [currentPrice, perpTick]);

  useEffect(() => {
    if (!containerRef.current) return;

    const themeOpts = chartThemeOptions(theme);
    const chart = createChart(containerRef.current, {
      layout: themeOpts.layout,
      grid: themeOpts.grid,
      crosshair: {
        vertLine: { visible: false, ...themeOpts.crosshair.vertLine },
        // labelVisible: false — DrawingCanvas draws its own single price label for the
        // cross/dot cursor modes; leaving this at its true default would render a second,
        // overlapping native price tag on the axis alongside our custom one.
        horzLine: { visible: false, labelVisible: false, ...themeOpts.crosshair.horzLine },
      },
      // Same minimumWidth as the sub-panels under this chart (RSIPanel), so
      // their plot areas are equally wide and the bars line up vertically.
      // mode read from the store so log scale survives the timezone remount.
      rightPriceScale: {
        ...themeOpts.rightPriceScale,
        minimumWidth: 72,
        mode: useChartStore.getState().logScale ? PriceScaleMode.Logarithmic : PriceScaleMode.Normal,
      },
      timeScale: {
        ...themeOpts.timeScale,
        timeVisible: true,
        secondsVisible: false,
      },
      width: containerRef.current.clientWidth,
      height: containerRef.current.clientHeight,
    });

    const style = useCandleStyleStore.getState();
    const { chartType: typeNow } = useChartStore.getState();
    const series = chart.addCandlestickSeries(
      candleSeriesOptions(style, typeNow === 'line', typeNow === 'footprint'),
    );
    // Additive close-price view for 'line' mode — added after the candles so
    // it draws on top; fed alongside them via utils/chartSeriesFeed.
    const lineSeries = chart.addLineSeries({
      visible: typeNow === 'line',
      color: lineSeriesColor(theme),
      lineWidth: 2,
      priceLineVisible: true,
      lastValueVisible: false,
    });
    const volumeSeries = chart.addHistogramSeries({
      color: style.upColor,
      priceScaleId: '',
      priceFormat: { type: 'volume' },
      lastValueVisible: false,
      priceLineVisible: false,
      visible: useChartStore.getState().volumeVisible,
    });
    volumeSeries.priceScale().applyOptions({
      scaleMargins: { top: 0.82, bottom: 0 },
    });

    chart.timeScale().subscribeVisibleTimeRangeChange((range) => {
      if (range) onRangeChange(range.from as number, range.to as number);
    });

    // Scroll-back pagination: once the visible window nears the oldest loaded
    // bar, ask the server for another page of older candles over the same WS.
    // Debounced because setData()'s own "fit content" default plus the
    // scrollToRealTime() that follows it both fire this same event in quick
    // succession right after every historical load — acting on the first
    // (transient, far-left) range instead of the settled one would trigger a
    // spurious loadMore on every page load / symbol switch.
    let loadMoreDebounceTimer: ReturnType<typeof setTimeout> | null = null;
    chart.timeScale().subscribeVisibleLogicalRangeChange((range) => {
      if (loadMoreDebounceTimer) clearTimeout(loadMoreDebounceTimer);
      if (!range || range.from > 50) return;
      loadMoreDebounceTimer = setTimeout(() => {
        // Replay shows a slice of already-loaded candles ending at cursorTime —
        // scrolling within that slice must not trigger a real backfill request.
        if (useReplayStore.getState().isActive) return;
        if (loadingMoreRef.current || reachedStartRef.current) return;
        const oldest = oldestTimeRef.current;
        const socket = wsRef.current;
        if (oldest == null || !socket || socket.readyState !== WebSocket.OPEN) return;
        loadingMoreRef.current = true;
        socket.send(JSON.stringify({ type: 'loadMore', before: oldest }));
      }, 200);
    });

    chart.subscribeCrosshairMove((param) => {
      const candleData = param.seriesData.get(series);
      if (
        param.time != null &&
        candleData &&
        'open' in candleData &&
        typeof candleData.open === 'number' &&
        typeof candleData.high === 'number' &&
        typeof candleData.low === 'number' &&
        typeof candleData.close === 'number'
      ) {
        const volumeData = param.seriesData.get(volumeSeries);
        const volume = volumeData && 'value' in volumeData && typeof volumeData.value === 'number'
          ? volumeData.value
          : 0;
        const nextCandle = {
          o: candleData.open,
          h: candleData.high,
          l: candleData.low,
          c: candleData.close,
          v: volume,
        };
        setHoveredCandle((previous) => (
          previous &&
          previous.o === nextCandle.o &&
          previous.h === nextCandle.h &&
          previous.l === nextCandle.l &&
          previous.c === nextCandle.c &&
          previous.v === nextCandle.v
            ? previous
            : nextCandle
        ));
      } else {
        setHoveredCandle((previous) => previous ? null : previous);
      }

      const price = candleData && 'close' in candleData && typeof candleData.close === 'number'
        ? candleData.close
        : null;
      onCrosshairMove(
        price,
        param.time ? (param.time as number) : null
      );
    });

    chartRef.current = chart;
    seriesRef.current = series;
    lineSeriesRef.current = lineSeries;
    volumeSeriesRef.current = volumeSeries;
    if (sharedChartRef)  sharedChartRef.current  = chart;
    if (sharedSeriesRef) sharedSeriesRef.current = series;
    if (sharedVolumeSeriesRef) sharedVolumeSeriesRef.current = volumeSeries;
    if (sharedLineSeriesRef) sharedLineSeriesRef.current = lineSeries;
    setChartReady(true);

    const observer = new ResizeObserver(() => {
      if (!containerRef.current) return;
      chart.applyOptions({
        width: containerRef.current.clientWidth,
        height: containerRef.current.clientHeight,
      });
    });
    observer.observe(containerRef.current);

    return () => {
      if (loadMoreDebounceTimer) clearTimeout(loadMoreDebounceTimer);
      setHoveredCandle(null);
      observer.disconnect();
      chart.remove();
      chartRef.current = null;
      seriesRef.current = null;
      lineSeriesRef.current = null;
      volumeSeriesRef.current = null;
      if (sharedChartRef)  sharedChartRef.current  = null;
      if (sharedSeriesRef) sharedSeriesRef.current = null;
      if (sharedVolumeSeriesRef) sharedVolumeSeriesRef.current = null;
      if (sharedLineSeriesRef) sharedLineSeriesRef.current = null;
    };
  }, [onRangeChange, onCrosshairMove, sharedChartRef, sharedSeriesRef, sharedVolumeSeriesRef, sharedLineSeriesRef]);

  // Re-skin the native chart (grid/axis/crosshair colors) on theme change without
  // recreating the chart, so zoom/pan state and data survive the switch.
  useEffect(() => {
    if (!chartRef.current) return;
    const themeOpts = chartThemeOptions(theme);
    chartRef.current.applyOptions({
      layout: themeOpts.layout,
      grid: themeOpts.grid,
      crosshair: {
        vertLine: { visible: false, ...themeOpts.crosshair.vertLine },
        horzLine: { visible: false, labelVisible: false, ...themeOpts.crosshair.horzLine },
      },
      rightPriceScale: themeOpts.rightPriceScale,
      timeScale: themeOpts.timeScale,
    });
    lineSeriesRef.current?.applyOptions({ color: lineSeriesColor(theme) });
  }, [theme]);

  // Log/linear toggle (PriceScaleButtons). Followed by a no-op logical-range
  // nudge so canvas overlays/drawings — which redraw on range change — re-map
  // prices through the new scale.
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    chart.priceScale('right').applyOptions({
      mode: logScale ? PriceScaleMode.Logarithmic : PriceScaleMode.Normal,
    });
    const ts = chart.timeScale();
    const r = ts.getVisibleLogicalRange();
    if (r) {
      ts.setVisibleLogicalRange({ from: r.from + 1e-6, to: r.to });
      ts.setVisibleLogicalRange(r);
    }
  }, [logScale]);

  // Apply user-configured candle colors; in 'line' chart mode make the candles
  // fully transparent and show the line.
  useEffect(() => {
    if (!seriesRef.current) return;
    const line = chartType === 'line';
    const footprint = chartType === 'footprint';
    seriesRef.current.applyOptions(
      candleSeriesOptions(candleStyle, line, footprint),
    );
    lineSeriesRef.current?.applyOptions({ visible: line });
  }, [
    chartType,
    candleStyle.upColor, candleStyle.downColor,
    candleStyle.borderUpColor, candleStyle.borderDownColor,
    candleStyle.wickUpColor, candleStyle.wickDownColor,
    candleStyle.bodyVisible, candleStyle.bordersVisible, candleStyle.wickVisible,
  ]);

  useEffect(() => {
    if (!volumeSeriesRef.current) return;
    const colors = { up: candleStyle.upColor, down: candleStyle.downColor };
    const volumeCandles = useMarketStore.getState().candles;
    volumeSeriesRef.current.setData(volumeCandles.map((candle) => toVolumeBar(candle, colors)));
  }, [candleStyle.upColor, candleStyle.downColor]);

  useEffect(() => {
    volumeSeriesRef.current?.applyOptions({ visible: volumeVisible });
  }, [volumeVisible]);

  useEffect(() => {
    // Switching symbol/interval invalidates any in-progress replay (it was
    // paused over the old dataset) — drop back to live cleanly rather than
    // leaving a stale replay session pointed at candles that no longer apply.
    useReplayStore.getState().exitReplay();

    // Clear stale data immediately so the old symbol doesn't linger
    setSeriesData(seriesRef.current, lineSeriesRef.current, [], volumeSeriesRef.current, currentVolumeColors());
    setCurrentPrice(null);
    setHoveredCandle(null);
    setConnected(false);
    oldestTimeRef.current = null;
    loadingMoreRef.current = false;
    reachedStartRef.current = false;
    appliedDecimalsRef.current = null;

    let ws: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let stopped = false;

    function connect() {
      if (stopped) return;
      const url = `${WS_BASE}/ws/candles/${activeSymbol}/${activeInterval}`;
      ws = new WebSocket(url);
      wsRef.current = ws;

      ws.onopen = () => setConnected(true);

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data as string) as {
            type: string;
            candles?: Candle[];
            candle?: Candle;
          };

          if (msg.type === 'historical' && msg.candles) {
            setCandles(msg.candles);
            oldestTimeRef.current = msg.candles[0]?.t ?? null;
            reachedStartRef.current = msg.candles.length === 0;
            if (seriesRef.current) {
              setSeriesData(seriesRef.current, lineSeriesRef.current, msg.candles, volumeSeriesRef.current, currentVolumeColors());
              // scrollToRealTime() alone isn't reliable here: if the user had
              // zoomed to an extreme bar spacing on a *previous* symbol, that
              // zoom carries over (the chart instance isn't recreated on
              // switch), and scrollToRealTime() can land on a stale position
              // instead of the new dataset's actual last bar. Set the visible
              // range explicitly from the new data's own length instead, which
              // doesn't depend on whatever zoom state the chart was already in.
              const total = msg.candles.length;
              if (total > 0) {
                const visibleBars = 100;
                chartRef.current?.timeScale().setVisibleLogicalRange({
                  from: Math.max(0, total - visibleBars),
                  to: total - 1 + 5,
                });
              }
            }
            const last = msg.candles.at(-1);
            if (last) setCurrentPrice(last.c);
          } else if (msg.type === 'historical_prepend' && msg.candles) {
            const older = msg.candles;
            loadingMoreRef.current = false;

            if (older.length === 0) {
              reachedStartRef.current = true;
              return;
            }

            const beforeCount = useMarketStore.getState().candles.length;
            prependCandles(older);
            const merged = useMarketStore.getState().candles;
            const added = merged.length - beforeCount;

            if (added <= 0) {
              // Every returned candle was already loaded — nothing new to show,
              // treat it the same as having reached the start to avoid
              // re-requesting the same page on every subsequent scroll tick.
              reachedStartRef.current = true;
              return;
            }

            oldestTimeRef.current = merged[0]?.t ?? oldestTimeRef.current;

            if (seriesRef.current && chartRef.current) {
              // Capture the current view before setData, since replacing the
              // series data resets the visible range — then restore it shifted
              // by however many bars were just prepended, so the user's scroll
              // position doesn't jump.
              const prevRange = chartRef.current.timeScale().getVisibleLogicalRange();
              setSeriesData(seriesRef.current, lineSeriesRef.current, merged, volumeSeriesRef.current, currentVolumeColors());
              if (prevRange) {
                chartRef.current.timeScale().setVisibleLogicalRange({
                  from: prevRange.from + added,
                  to: prevRange.to + added,
                });
              }
            }
          } else if (msg.type === 'update' && msg.candle) {
            const c = msg.candle;
            appendCandle(c);
            // Keep the store/WS flowing normally in the background even during
            // replay (so exiting is instant, no gap/reload) — just don't paint
            // this live tick onto the chart or legend while looking at the past.
            const inReplay = useReplayStore.getState().isActive;
            if (!inReplay) {
              if (seriesRef.current) {
                updateSeriesBar(seriesRef.current, lineSeriesRef.current, c, volumeSeriesRef.current, currentVolumeColors());
              }
              setCurrentPrice(c.c);
            }
          }
        } catch {
          // ignore malformed messages
        }
      };

      ws.onclose = () => {
        setConnected(false);
        if (!stopped) {
          reconnectTimer = setTimeout(connect, 2000);
        }
      };

      ws.onerror = () => {
        ws?.close();
      };
    }

    connect();

    return () => {
      stopped = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      ws?.close();
      wsRef.current = null;
      setConnected(false);
    };
  }, [activeSymbol, activeInterval, setCandles, appendCandle, prependCandles]);

  const exchange = getExchange(activeSymbol);
  const candleUp = displayCandle ? displayCandle.c >= displayCandle.o : true;
  const candleChangePercent = displayCandle && displayCandle.o !== 0
    ? ((displayCandle.c - displayCandle.o) / displayCandle.o) * 100
    : null;
  const livePriceUp = fallbackCandle ? fallbackCandle.c >= fallbackCandle.o : true;
  const linePriceY = chartType === 'line' && currentPrice !== null
    ? seriesRef.current?.priceToCoordinate(currentPrice) ?? null
    : null;

  return (
    <div className="relative w-full h-full z-10">
      <div className="chart-legend absolute top-2 left-3 right-[76px] z-20 flex flex-col items-start gap-1 pointer-events-none select-none">
        <div className="chart-legend-readout flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="chart-legend-symbol flex items-center gap-1.5">
            <CoinIcon symbol={activeSymbol} size={18} />
            <span className="text-[var(--chart-text)] text-sm font-semibold tracking-wider">{visibleSymbol(activeSymbol)}</span>
            {exchange && <span className="text-[var(--text-muted)] text-xs">· {exchange}</span>}
            <span className="text-[var(--text-muted)] text-xs">· {activeInterval}</span>
          </span>
          {displayCandle && (
            <span className={`chart-candle-readout text-xs font-mono ${candleUp ? 'text-[#089981]' : 'text-[#F23645]'}`}>
              O {formatSymbolPrice(displayCandle.o)} H {formatSymbolPrice(displayCandle.h)} L {formatSymbolPrice(displayCandle.l)} C {formatSymbolPrice(displayCandle.c)}
              {candleChangePercent !== null && ` ${candleChangePercent >= 0 ? '+' : ''}${candleChangePercent.toFixed(2)}%`}
            </span>
          )}
          {displayPrice !== null && (
            <span className={`text-sm font-mono font-bold ${candleUp ? 'text-[#089981]' : 'text-[#F23645]'}`}>
              {formatSymbolPrice(displayPrice)}
            </span>
          )}
          <span className={`w-1.5 h-1.5 rounded-full ${connected ? 'bg-[#089981]' : 'bg-[#F23645]'}`} title={connected ? 'Live' : 'Reconnecting…'} />
        </div>
        {displayCandle && volumeVisible && (
          <div className="chart-volume-readout text-xs font-mono text-[var(--text-muted)]">
            Volume <span className={candleUp ? 'text-[#089981]' : 'text-[#F23645]'}>
              {displayCandle.v.toLocaleString(undefined, { maximumFractionDigits: 2 })}
            </span>
          </div>
        )}
      </div>
      <div ref={containerRef} data-tv-chart-root className="w-full h-full" />
      {linePriceY !== null && currentPrice !== null && (
        <div
          className={`absolute right-0 z-30 -translate-y-1/2 rounded-sm px-1.5 py-0.5 text-xs font-mono font-semibold text-white pointer-events-none ${livePriceUp ? 'bg-[#089981]' : 'bg-[#F23645]'}`}
          style={{ top: linePriceY }}
        >
          {formatSymbolPrice(currentPrice)}
        </div>
      )}
      <FootprintCanvas chartRef={chartRef} seriesRef={seriesRef} chartReady={chartReady} />
    </div>
  );
}
