import { create } from 'zustand';
import { saveLocal } from '../services/persist';
import { supportsInterval } from '../utils/symbol';
import type { Candle, MarketType, CandleInterval } from '../types/market';

export interface IntervalGroup {
  label: string;
  items: CandleInterval[];
}

// Single source of truth for the selectable intervals, in duration order —
// drives the Timeframe dropdown, the favorite-pill sort order, and the
// filter that drops stale stored favorites.
export const INTERVAL_GROUPS: IntervalGroup[] = [
  { label: 'Minutes', items: ['1m', '3m', '5m', '15m', '30m'] },
  { label: 'Hours',   items: ['1h', '2h', '4h', '6h', '8h', '12h'] },
  { label: 'Days',    items: ['1d', '3d'] },
  { label: 'Weeks',   items: ['1w'] },
  { label: 'Months',  items: ['1M'] },
];

export const ALL_INTERVALS: CandleInterval[] = INTERVAL_GROUPS.flatMap((g) => g.items);

const FAV_INTERVALS_KEY = 'dsa-fav-intervals';
const MAX_CANDLES = 10_000;

function loadInitialFavoriteIntervals(): CandleInterval[] {
  try {
    const raw = localStorage.getItem(FAV_INTERVALS_KEY);
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      // Drop anything that isn't a currently-known interval so a removed or
      // renamed interval can't render a broken pill.
      if (Array.isArray(parsed)) {
        return ALL_INTERVALS.filter((iv) => parsed.includes(iv));
      }
    }
  } catch { /* ignore malformed/blocked storage */ }
  return [];
}

interface MarketState {
  activeSymbol: string;
  activeMarket: MarketType;
  activeInterval: CandleInterval;
  candles: Candle[];
  isLoading: boolean;
  favoriteIntervals: CandleInterval[];

  setSymbol: (symbol: string) => void;
  setActiveSymbol: (symbol: string) => void;
  setMarket: (market: MarketType) => void;
  setInterval: (interval: CandleInterval) => void;
  setActiveInterval: (interval: CandleInterval) => void;
  setCandles: (candles: Candle[]) => void;
  appendCandle: (candle: Candle) => void;
  prependCandles: (older: Candle[]) => void;
  setLoading: (v: boolean) => void;
  toggleFavoriteInterval: (interval: CandleInterval) => void;
}

export const useMarketStore = create<MarketState>((set, get) => ({
  activeSymbol: 'BTCUSDT',
  activeMarket: 'crypto',
  activeInterval: '1h',
  candles: [],
  isLoading: false,
  favoriteIntervals: loadInitialFavoriteIntervals(),

  setSymbol: (symbol) => set((state) => ({
    activeSymbol: symbol,
    activeInterval: supportsInterval(symbol, state.activeInterval) ? state.activeInterval : '1h',
    candles: [],
  })),
  setActiveSymbol: (symbol) => set((state) => ({
    activeSymbol: symbol,
    activeInterval: supportsInterval(symbol, state.activeInterval) ? state.activeInterval : '1h',
    candles: [],
  })),
  setMarket:         (market)   => set({ activeMarket: market }),
  setInterval: (interval) => set((state) => (
    supportsInterval(state.activeSymbol, interval) ? { activeInterval: interval, candles: [] } : {}
  )),
  setActiveInterval: (interval) => set((state) => (
    supportsInterval(state.activeSymbol, interval) ? { activeInterval: interval, candles: [] } : {}
  )),
  setCandles: (candles) => set({ candles }),
  appendCandle: (candle) =>
    set((state) => {
      const last = state.candles.at(-1);
      if (last && last.t === candle.t) {
        return { candles: [...state.candles.slice(0, -1), candle] };
      }
      return { candles: [...state.candles, candle].slice(-MAX_CANDLES) };
    }),
  prependCandles: (older) =>
    set((state) => {
      if (older.length === 0) return {};
      const firstT = state.candles[0]?.t;
      const filtered = firstT !== undefined ? older.filter((c) => c.t < firstT) : older;
      if (filtered.length === 0) return {};
      return { candles: [...filtered, ...state.candles].slice(-MAX_CANDLES) };
    }),
  setLoading: (isLoading) => set({ isLoading }),
  toggleFavoriteInterval: (interval) => {
    const favs = get().favoriteIntervals;
    const next = favs.includes(interval)
      ? favs.filter((iv) => iv !== interval)
      : [...favs, interval];
    set({ favoriteIntervals: next });
    saveLocal(FAV_INTERVALS_KEY, JSON.stringify(next));
  },
}));
