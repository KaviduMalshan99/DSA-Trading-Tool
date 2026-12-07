import { useEffect, useState } from 'react';
import { api } from '../../services/api';
import { useMarketStore } from '../../store/marketStore';
import { formatPrice } from '../../utils/priceFormat';
import { CoinIcon } from '../UI/CoinIcon';
import { getExchange } from '../../utils/exchange';
import { isMexc, ticker24hUrl, usePerpTick, visibleSymbol } from '../../utils/symbol';

interface Ticker24hr {
  lastPrice: string;
  priceChange: string;
  priceChangePercent: string;
  highPrice: string;
  lowPrice: string;
  volume: string;
}

export function MarketInfo() {
  const { activeSymbol } = useMarketStore();
  const [ticker, setTicker] = useState<Ticker24hr | null>(null);
  const [loading, setLoading] = useState(true);
  const perpTick = usePerpTick(activeSymbol);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setTicker(null);

    async function fetchTicker() {
      try {
        let data: Ticker24hr;
        if (isMexc(activeSymbol)) {
          data = await api.symbolTicker(activeSymbol);
        } else {
          const res = await fetch(ticker24hUrl(activeSymbol));
          if (!res.ok) throw new Error(`Ticker request failed (${res.status})`);
          data = await res.json() as Ticker24hr;
        }
        if (!cancelled) { setTicker(data); setLoading(false); }
      } catch {
        if (!cancelled) { setTicker(null); setLoading(false); }
      }
    }

    fetchTicker();
    const interval = setInterval(fetchTicker, 10_000);
    return () => { cancelled = true; clearInterval(interval); };
  }, [activeSymbol]);

  const price      = ticker ? parseFloat(ticker.lastPrice)         : null;
  const change     = ticker ? parseFloat(ticker.priceChange)       : null;
  const changePct  = ticker ? parseFloat(ticker.priceChangePercent): null;
  const high       = ticker ? parseFloat(ticker.highPrice)         : null;
  const low        = ticker ? parseFloat(ticker.lowPrice)          : null;
  const isPositive = changePct !== null && changePct >= 0;

  const fmt = (v: number) => (perpTick ? formatPrice(v, perpTick.decimals) : formatPrice(v));

  const displayPrice = price;
  const exchange = getExchange(activeSymbol);

  return (
    <div className="p-3 border-b border-[var(--border-color)] bg-[var(--bg-app)]">
      <div className="flex items-center gap-2 text-xs text-[var(--text-muted)] uppercase tracking-wider mb-1">
        <CoinIcon symbol={activeSymbol} size={20} />
        <span>{visibleSymbol(activeSymbol)}</span>
        {exchange && <span className="text-[10px]">· {exchange}</span>}
      </div>

      {loading ? (
        <div className="text-[var(--text-muted)] text-sm">Loading...</div>
      ) : displayPrice !== null ? (
        <>
          <div className="text-xl font-mono font-bold text-[var(--text-primary)]">
            {fmt(displayPrice)}
          </div>

          {changePct !== null && change !== null && (
            <div className={`text-xs font-mono mt-0.5 ${isPositive ? 'text-green-400' : 'text-red-400'}`}>
              {isPositive ? '+' : ''}{fmt(change)}
              {' '}({isPositive ? '+' : ''}{changePct.toFixed(2)}%)
            </div>
          )}

          <div className="mt-2 grid grid-cols-2 gap-x-2 gap-y-0.5 text-xs">
            <span className="text-[var(--text-muted)]">24H H</span>
            <span className="text-[var(--text-secondary)] font-mono text-right">{high !== null ? fmt(high) : '—'}</span>
            <span className="text-[var(--text-muted)]">24H L</span>
            <span className="text-[var(--text-secondary)] font-mono text-right">{low !== null ? fmt(low) : '—'}</span>
          </div>
        </>
      ) : (
        <div className="text-[var(--text-muted)] text-sm">No data</div>
      )}
    </div>
  );
}
