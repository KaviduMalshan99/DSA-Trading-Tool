import { useEffect, useState } from 'react';
import { api } from '../../services/api';
import { useMarketStore } from '../../store/marketStore';
import { useWatchlistStore } from '../../store/watchlistStore';
import type { MarketType } from '../../types/market';
import { getExchange } from '../../utils/exchange';
import { isPerp, visibleSymbol } from '../../utils/symbol';
import { CoinIcon } from '../UI/CoinIcon';
import { ExchangeBadge } from '../UI/ExchangeBadge';
import { Modal } from '../UI/Modal';

const MARKETS: MarketType[] = ['crypto', 'forex', 'stocks'];
const SEARCH_DEBOUNCE_MS = 300;

interface SymbolSearchModalProps {
  onClose: () => void;
  onSymbolSelect?: () => void;
}

function PlusIcon() {
  return (
    <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5" fill="none">
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5" fill="none">
      <path d="M20 6L9 17l-5-5" />
    </svg>
  );
}

export function SymbolSearchModal({ onClose, onSymbolSelect }: SymbolSearchModalProps) {
  const { activeMarket, activeSymbol, setActiveSymbol, setMarket } = useMarketStore();
  const { symbols: watchlist, addSymbol } = useWatchlistStore();
  const [search, setSearch] = useState('');
  const [results, setResults] = useState<string[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  const query = search.trim();

  useEffect(() => {
    if (!query || activeMarket !== 'crypto') {
      setResults([]);
      setSearching(false);
      setSearchError(null);
      return;
    }

    setResults([]);
    setSearching(true);
    setSearchError(null);
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const { results: found } = await api.searchSymbols(query, activeMarket);
        const filtered = found.filter((symbol) => symbol.endsWith('USDT') || symbol.endsWith('USDT.P'));
        if (!cancelled) setResults(filtered);
      } catch (error) {
        if (!cancelled) {
          setResults([]);
          setSearchError(error instanceof Error ? error.message : 'Symbol search failed.');
        }
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, SEARCH_DEBOUNCE_MS);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [activeMarket, query]);

  return (
    <Modal title="Add symbols" onClose={onClose} width={560}>
      <div className="p-3">
        <div className="flex gap-1 mb-3">
          {MARKETS.map((market) => (
            <button
              key={market}
              type="button"
              onClick={() => setMarket(market)}
              className={`flex-1 py-1.5 rounded text-xs capitalize font-medium transition-colors ${
                activeMarket === market
                  ? 'bg-[var(--accent)] text-[var(--accent-foreground)]'
                  : 'text-[var(--text-muted)] hover:bg-[var(--bg-hover)]'
              }`}
            >
              {market}
            </button>
          ))}
        </div>

        <input
          type="text"
          aria-label="Search coins"
          placeholder="Search coins or trading pairs"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          className="w-full px-3 py-2 text-sm bg-[var(--bg-app)] border border-[var(--border-color)] rounded text-[var(--text-primary)] outline-none focus:border-[var(--accent)] themed-placeholder"
        />

        <div className="mt-3 max-h-[55vh] overflow-y-auto">
          {activeMarket !== 'crypto' ? (
            <div className="px-3 py-6 text-center text-sm text-[var(--text-muted)]">
              {activeMarket} symbol search is coming soon.
            </div>
          ) : !query ? (
            <div className="px-3 py-6 text-center text-sm text-[var(--text-muted)]">
              Search for a symbol to add it to your watchlist.
            </div>
          ) : searching ? (
            <div className="px-3 py-4 text-sm text-[var(--text-muted)]">Searching symbols…</div>
          ) : searchError ? (
            <div role="alert" className="px-3 py-4 text-sm text-red-400">{searchError}</div>
          ) : results.length === 0 ? (
            <div className="px-3 py-4 text-sm text-[var(--text-muted)]">No matching symbols found.</div>
          ) : (
            <div className="divide-y divide-[var(--border-color)]">
              {results.map((symbol) => {
                const inWatchlist = watchlist.includes(symbol);
                const exchange = getExchange(symbol);

                return (
                  <div key={symbol} className="flex items-center gap-2 px-2 py-1.5 hover:bg-[var(--bg-hover)]">
                    <button
                      type="button"
                      onClick={() => {
                        setActiveSymbol(symbol);
                        onClose();
                        onSymbolSelect?.();
                      }}
                      className={`flex flex-1 min-w-0 items-center gap-2 text-left text-sm font-mono ${
                        activeSymbol === symbol ? 'text-[var(--accent)]' : 'text-[var(--text-primary)]'
                      }`}
                    >
                      <CoinIcon symbol={symbol} size={20} />
                      <span className="min-w-0 flex-1 truncate">{visibleSymbol(symbol)}</span>
                    </button>
                    <div className="ml-auto flex flex-shrink-0 items-center gap-2">
                      {exchange && <ExchangeBadge exchange={exchange} />}
                      {isPerp(symbol) && (
                        <span
                          className="flex-shrink-0 px-1.5 py-px rounded-full text-[9px] font-sans font-medium leading-tight"
                          style={{ color: 'var(--accent)', background: 'color-mix(in srgb, var(--accent) 12%, transparent)' }}
                        >
                          PERP
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => addSymbol(symbol)}
                        disabled={inWatchlist}
                        aria-label={inWatchlist ? `${symbol} already in watchlist` : `Add ${symbol} to watchlist`}
                        title={inWatchlist ? 'Already in watchlist' : 'Add to watchlist'}
                        className={`w-8 h-8 flex items-center justify-center rounded-full flex-shrink-0 ${
                          inWatchlist
                            ? 'text-emerald-500'
                            : 'text-[var(--text-muted)] hover:text-[var(--accent-foreground)] hover:bg-[var(--accent)]'
                        }`}
                      >
                        {inWatchlist ? <CheckIcon /> : <PlusIcon />}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}
