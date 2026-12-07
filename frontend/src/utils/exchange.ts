// Exchange labels for display (watchlist, search, chart legend, MarketInfo).

// backend/app/market/providers/stocks.py — all NASDAQ-listed except SPY.
const STOCK_EXCHANGES: Record<string, string | null> = {
  AAPL: 'NASDAQ',
  MSFT: 'NASDAQ',
  GOOGL: 'NASDAQ',
  AMZN: 'NASDAQ',
  TSLA: 'NASDAQ',
  NVDA: 'NASDAQ',
  META: 'NASDAQ',
  SPY: null, // NYSE Arca ETF; no label until there's a data source for it.
};

// backend/app/market/providers/forex.py — OTC, no single exchange to show.
const FOREX_PAIRS = new Set(['EURUSD', 'GBPUSD', 'USDJPY', 'AUDUSD', 'USDCAD', 'USDCHF']);

/**
 * Exchange to label `symbol` with, or null when there's nothing to show.
 * Unqualified crypto symbols remain Binance for saved-list compatibility.
 */
export function getExchange(symbol: string): string | null {
  const upper = symbol.toUpperCase();
  const separator = upper.indexOf(':');
  if (separator >= 0) {
    const exchange = upper.slice(0, separator);
    if (exchange === 'MEXC') return 'MEXC';
    if (exchange === 'BINANCE') return 'BINANCE';
  }
  const pair = upper.replace(/^(?:BINANCE|MEXC):/, '').replace(/\.P$/, '');
  if (pair in STOCK_EXCHANGES) return STOCK_EXCHANGES[pair];
  if (FOREX_PAIRS.has(pair)) return null;
  return 'BINANCE';
}
