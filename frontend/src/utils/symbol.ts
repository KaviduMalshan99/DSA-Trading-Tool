// Spot symbols keep their pair; perpetuals use a ".P" suffix. MEXC listings
// also carry an exchange prefix so they remain distinct from Binance pairs.

import { useEffect, useState } from 'react';
import { api } from '../services/api';

export const PERP_SUFFIX = '.P';
export const MEXC_SUPPORTED_INTERVALS = new Set([
  '1m', '5m', '15m', '30m', '1h', '4h', '8h', '1d', '1w', '1M',
]);

export function isPerp(symbol: string): boolean {
  return symbol.toUpperCase().endsWith(PERP_SUFFIX);
}

export function isMexc(symbol: string): boolean {
  return symbol.toUpperCase().startsWith('MEXC:');
}

export function supportsInterval(symbol: string, interval: string): boolean {
  return !isMexc(symbol) || MEXC_SUPPORTED_INTERVALS.has(interval);
}

/** Strip the exchange prefix while retaining the perpetual suffix for display. */
export function visibleSymbol(symbol: string): string {
  return symbol.replace(/^(?:BINANCE|MEXC):/i, '');
}

/** "MEXC:BTCUSDT.P" → "BTCUSDT"; spot symbols are returned as-is. */
export function rawSymbol(symbol: string): string {
  const visible = visibleSymbol(symbol);
  return isPerp(visible) ? visible.slice(0, -PERP_SUFFIX.length) : visible;
}

/** Binance 24h ticker URL; MEXC tickers are fetched through the backend API. */
export function ticker24hUrl(symbol: string): string {
  const raw = encodeURIComponent(rawSymbol(symbol).toUpperCase());
  return isPerp(symbol)
    ? `https://fapi.binance.com/fapi/v1/ticker/24hr?symbol=${raw}`
    : `https://api.binance.com/api/v3/ticker/24hr?symbol=${raw}`;
}

// ── Perp tick size ──────────────────────────────────────────────────────────
// Perpetual prices sit on a coarser grid than spot, so they use the exchange's
// tick precision. Spot keeps the magnitude-based decimals from priceFormat.ts.

export interface TickInfo {
  decimals: number;
  minMove: number;
}

const tickCache = new Map<string, TickInfo | null>();
const inflight = new Map<string, Promise<TickInfo | null>>();

function parseTick(tick: string): TickInfo | null {
  const minMove = Number(tick);
  if (!Number.isFinite(minMove) || minMove <= 0) return null;
  const frac = tick.includes('.') ? tick.split('.')[1].replace(/0+$/, '') : '';
  return { decimals: frac.length, minMove };
}

function loadTick(symbol: string): Promise<TickInfo | null> {
  const key = symbol.toUpperCase();
  const existing = inflight.get(key);
  if (existing) return existing;
  const p = api.symbolInfo(key)
    .then((r) => parseTick(r.tick_size))
    .catch(() => null)
    .then((info) => { tickCache.set(key, info); inflight.delete(key); return info; });
  inflight.set(key, p);
  return p;
}

/** Tick info for a perpetual (null for spot, or until/unless it loads). */
export function usePerpTick(symbol: string): TickInfo | null {
  const key = symbol.toUpperCase();
  const [info, setInfo] = useState<TickInfo | null>(() => (isPerp(key) ? tickCache.get(key) ?? null : null));
  useEffect(() => {
    if (!isPerp(key)) { setInfo(null); return; }
    if (tickCache.has(key)) { setInfo(tickCache.get(key) ?? null); return; }
    setInfo(null);
    let cancelled = false;
    loadTick(key).then((v) => { if (!cancelled) setInfo(v); });
    return () => { cancelled = true; };
  }, [key]);
  return info;
}
