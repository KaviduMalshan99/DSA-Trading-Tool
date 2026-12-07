import { useCallback, useEffect, useRef, useState } from 'react';
import { type IChartApi, type ISeriesApi } from 'lightweight-charts';
import { useChartStore } from '../../store/chartStore';
import { useMarketStore } from '../../store/marketStore';
import { toChartTime } from '../../utils/chartTime';
import type { CandleInterval } from '../../types/market';
import { getExchange } from '../../utils/exchange';

const WS_BASE = import.meta.env.VITE_WS_URL ?? 'ws://localhost:8000';
const ROW_TICKS = 10;

interface Trade {
  id: number;
  t: number;
  p: string;
  q: string;
  m: boolean;
}

interface Level {
  buy: number;
  sell: number;
}

type FootprintBars = Map<number, Map<number, Level>>;

interface FootprintMessage {
  type: string;
  message?: string;
  tickSize?: string;
  trades?: Trade[];
  trade?: Trade;
}

interface FootprintCanvasProps {
  chartRef: React.RefObject<IChartApi | null>;
  seriesRef: React.RefObject<ISeriesApi<'Candlestick'> | null>;
  chartReady: boolean;
}

function candleStart(timestamp: number, interval: CandleInterval): number {
  const match = /^(\d+)([mhdwM])$/.exec(interval);
  if (!match) return timestamp;

  const amount = Number(match[1]);
  const unit = match[2];
  if (unit === 'M') {
    const date = new Date(timestamp);
    return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
  }

  const duration = amount * ({
    m: 60_000,
    h: 3_600_000,
    d: 86_400_000,
    w: 604_800_000,
  }[unit] ?? 60_000);
  const offset = unit === 'w' ? -3 * 86_400_000 : 0;
  return Math.floor((timestamp - offset) / duration) * duration + offset;
}

function significant(value: number): string {
  if (value !== 0 && Math.abs(value) < 0.01) return value.toExponential(1);
  return value.toLocaleString(undefined, {
    maximumSignificantDigits: 3,
    notation: 'compact',
  });
}

function tradeRow(price: number, step: number): number {
  return Number((Math.floor((price + step * 1e-7) / step) * step).toPrecision(12));
}

function addTrade(
  bars: FootprintBars,
  trade: Trade,
  interval: CandleInterval,
  step: number,
): void {
  const price = Number(trade.p);
  const quantity = Number(trade.q);
  if (!Number.isFinite(price) || !Number.isFinite(quantity) || price <= 0 || quantity <= 0) return;

  const time = candleStart(trade.t, interval);
  const row = tradeRow(price, step);
  let levels = bars.get(time);
  if (!levels) {
    levels = new Map();
    bars.set(time, levels);
  }

  const level = levels.get(row) ?? { buy: 0, sell: 0 };
  if (trade.m) level.sell += quantity;
  else level.buy += quantity;
  levels.set(row, level);

  if (bars.size > 2000) {
    const oldest = bars.keys().next().value as number | undefined;
    if (oldest !== undefined) bars.delete(oldest);
  }
}

export function FootprintCanvas({ chartRef, seriesRef, chartReady }: FootprintCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const barsRef = useRef<FootprintBars>(new Map());
  const rowStepRef = useRef(0);
  const lastTradeIdRef = useRef(-1);
  const drawRef = useRef<() => void>(() => {});
  const frameRef = useRef<number | null>(null);
  const chartType = useChartStore((state) => state.chartType);
  const activeSymbol = useMarketStore((state) => state.activeSymbol);
  const activeInterval = useMarketStore((state) => state.activeInterval);
  const exchange = getExchange(activeSymbol) ?? 'BINANCE';
  const [status, setStatus] = useState('');
  const enabled = chartType === 'footprint';

  const scheduleDraw = useCallback(() => {
    if (frameRef.current !== null) return;
    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = null;
      drawRef.current();
    });
  }, []);

  useEffect(() => {
    if (!enabled || !chartReady) return;

    let stopped = false;
    let feedError: string | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let socket: WebSocket | null = null;
    barsRef.current.clear();
    rowStepRef.current = 0;
    lastTradeIdRef.current = -1;
    setStatus(`Connecting to ${exchange} trades…`);

    function connect() {
      if (stopped) return;
      feedError = null;
      setStatus(`Connecting to ${exchange} trades…`);
      socket = new WebSocket(`${WS_BASE}/ws/footprint/${activeSymbol}/${activeInterval}`);

      socket.onmessage = (event) => {
        let message: FootprintMessage;
        try {
          message = JSON.parse(event.data as string) as FootprintMessage;
        } catch {
          feedError = 'Footprint feed returned invalid data';
          setStatus(feedError);
          socket?.close();
          return;
        }

        if (message.type === 'error') {
          feedError = message.message ?? 'Footprint feed failed';
          setStatus(feedError);
          socket?.close();
          return;
        }

        if (message.type === 'historical') {
          const tickSize = Number(message.tickSize);
          if (!Number.isFinite(tickSize) || tickSize <= 0 || !Array.isArray(message.trades)) {
            feedError = 'Footprint feed returned invalid history';
            setStatus(feedError);
            socket?.close();
            return;
          }

          barsRef.current.clear();
          rowStepRef.current = tickSize * ROW_TICKS;
          for (const trade of message.trades) {
            addTrade(barsRef.current, trade, activeInterval, rowStepRef.current);
          }
          lastTradeIdRef.current = message.trades.at(-1)?.id ?? -1;
          setStatus(
            message.trades.length
              ? `${exchange} footprint · last ${message.trades.length.toLocaleString()} trades only`
              : `${exchange} footprint · waiting for trades`,
          );
          scheduleDraw();
          return;
        }

        if (message.type === 'trade' && message.trade) {
          if (message.trade.id <= lastTradeIdRef.current || rowStepRef.current <= 0) return;
          lastTradeIdRef.current = message.trade.id;
          addTrade(barsRef.current, message.trade, activeInterval, rowStepRef.current);
          scheduleDraw();
        }
      };

      socket.onerror = () => {
        feedError = `${exchange} footprint connection failed`;
        setStatus(feedError);
        socket?.close();
      };

      socket.onclose = () => {
        if (!stopped) {
          setStatus(feedError ? `${feedError} · retrying…` : `Reconnecting to ${exchange} trades…`);
          reconnectTimer = setTimeout(connect, 2000);
        }
      };
    }

    connect();
    return () => {
      stopped = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      socket?.close();
      barsRef.current.clear();
      if (frameRef.current !== null) {
        cancelAnimationFrame(frameRef.current);
        frameRef.current = null;
      }
    };
  }, [activeInterval, activeSymbol, chartReady, enabled, exchange, scheduleDraw]);

  useEffect(() => {
    if (!enabled || !chartReady) return;
    const chart = chartRef.current;
    const series = seriesRef.current;
    const canvas = canvasRef.current;
    if (!chart || !series || !canvas) return;

    const draw = () => {
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      if (width <= 0 || height <= 0) return;

      const dpr = window.devicePixelRatio || 1;
      const pixelWidth = Math.round(width * dpr);
      const pixelHeight = Math.round(height * dpr);
      if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
        canvas.width = pixelWidth;
        canvas.height = pixelHeight;
      }

      const context = canvas.getContext('2d');
      if (!context) return;
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
      context.clearRect(0, 0, width, height);

      const step = rowStepRef.current;
      if (step <= 0) return;

      const timeScale = chart.timeScale();
      const barWidth = Math.max(48, Math.min(90, (timeScale.options().barSpacing ?? 6) * 0.9));
      const topPrice = series.coordinateToPrice(0);
      const bottomPrice = series.coordinateToPrice(height);
      const visiblePriceRange = topPrice !== null && bottomPrice !== null
        ? Math.abs(topPrice - bottomPrice)
        : 0;
      const pixelsPerRow = 20;
      const visibleStep = visiblePriceRange > 0
        ? (visiblePriceRange * pixelsPerRow) / height
        : step;
      const displayStep = Math.max(step, Math.ceil(visibleStep / step) * step);
      const labelColor = getComputedStyle(document.documentElement)
        .getPropertyValue('--text-primary').trim() || '#ffffff';
      context.font = '9px ui-monospace, SFMono-Regular, Menlo, monospace';
      context.textAlign = 'center';
      context.textBaseline = 'middle';

      for (const [time, levels] of barsRef.current) {
        const x = timeScale.timeToCoordinate(toChartTime(time));
        if (x === null || x < -barWidth || x > width + barWidth) continue;

        const displayLevels = new Map<number, Level>();
        for (const [price, level] of levels) {
          const row = tradeRow(price, displayStep);
          const aggregate = displayLevels.get(row) ?? { buy: 0, sell: 0 };
          aggregate.buy += level.buy;
          aggregate.sell += level.sell;
          displayLevels.set(row, aggregate);
        }

        let maxVolume = 0;
        let pocRow = 0;
        let pocVolume = -1;
        for (const [price, level] of displayLevels) {
          const total = level.buy + level.sell;
          maxVolume = Math.max(maxVolume, total);
          if (total > pocVolume) {
            pocVolume = total;
            pocRow = price;
          }
        }

        for (const [price, level] of displayLevels) {
          const y1 = series.priceToCoordinate(price);
          const y2 = series.priceToCoordinate(price + displayStep);
          if (y1 === null || y2 === null) continue;
          const top = Math.min(y1, y2);
          const cellHeight = Math.abs(y2 - y1);
          if (top + cellHeight < 0 || top > height || cellHeight < 1) continue;

          const halfWidth = barWidth / 2;
          const sellRatio = maxVolume ? level.sell / maxVolume : 0;
          const buyRatio = maxVolume ? level.buy / maxVolume : 0;
          context.fillStyle = `rgba(242, 54, 69, ${0.12 + sellRatio * 0.58})`;
          context.fillRect(x - halfWidth, top, halfWidth, cellHeight);
          context.fillStyle = `rgba(8, 153, 129, ${0.12 + buyRatio * 0.58})`;
          context.fillRect(x, top, halfWidth, cellHeight);

          if (price === pocRow) {
            context.strokeStyle = '#f0b90b';
            context.lineWidth = 1;
            context.strokeRect(x - halfWidth, top, barWidth, cellHeight);
          }

          if (cellHeight >= 11 && halfWidth >= 19) {
            context.save();
            context.beginPath();
            context.rect(x - halfWidth, top, barWidth, cellHeight);
            context.clip();
            context.fillStyle = labelColor;
            context.fillText(significant(level.sell), x - halfWidth / 2, top + cellHeight / 2);
            context.fillText(significant(level.buy), x + halfWidth / 2, top + cellHeight / 2);
            context.restore();
          }
        }
      }
    };

    drawRef.current = draw;
    const redraw = () => scheduleDraw();
    const resizeObserver = new ResizeObserver(redraw);
    resizeObserver.observe(canvas);
    chart.timeScale().subscribeVisibleLogicalRangeChange(redraw);
    chart.timeScale().subscribeVisibleTimeRangeChange(redraw);
    scheduleDraw();

    return () => {
      resizeObserver.disconnect();
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(redraw);
      chart.timeScale().unsubscribeVisibleTimeRangeChange(redraw);
      drawRef.current = () => {};
    };
  }, [chartReady, chartRef, enabled, scheduleDraw, seriesRef]);

  if (!enabled) return null;

  return (
    <>
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className="absolute inset-0 z-10 h-full w-full pointer-events-none"
      />
      <div
        className="absolute top-12 right-[82px] z-20 rounded bg-[var(--bg-panel)]/90 px-2 py-1 text-[10px] text-[var(--text-muted)] pointer-events-none"
        title="Footprint volumes use Binance aggTrade data and show only the most recent 5,000 aggregate trades."
      >
        {status || 'Loading Binance footprint…'}
      </div>
    </>
  );
}
