import { Fragment, useMemo, useState } from 'react';
import { useMarketStore } from '../../store/marketStore';
import { TAG_COLORS, useWatchlistStore } from '../../store/watchlistStore';
import type { MarketType } from '../../types/market';
import { CoinIcon } from '../UI/CoinIcon';
import { ExchangeBadge } from '../UI/ExchangeBadge';
import { CoinTagFlag } from './CoinTagFlag';
import { getExchange } from '../../utils/exchange';
import { visibleSymbol } from '../../utils/symbol';
import { SymbolSearchModal } from './SymbolSearchModal';

const MARKETS: MarketType[] = ['crypto', 'forex', 'stocks'];

interface SymbolListProps {
  onSymbolSelect?: () => void;
}

function PlusIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5" fill="none">
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

export function SymbolList({ onSymbolSelect }: SymbolListProps) {
  const { activeSymbol, activeMarket, setActiveSymbol, setMarket } = useMarketStore();
  const { symbols: watchlist, tagColors } = useWatchlistStore();
  const [searchOpen, setSearchOpen] = useState(false);

  // Display-only ordering: tagged coins first, grouped by colour in TAG_COLORS
  // order, then untagged. The stable sort keeps the saved watchlist order inside
  // each group; the stored array itself is never reordered.
  const { sortedWatchlist, taggedCount } = useMemo(() => {
    const rank = (sym: string) => {
      const c = tagColors[sym];
      if (!c) return Number.MAX_SAFE_INTEGER;
      const i = TAG_COLORS.indexOf(c);
      return i === -1 ? TAG_COLORS.length : i; // unknown/legacy colour: still tagged, after known ones
    };
    const sorted = [...watchlist].sort((a, b) => rank(a) - rank(b));
    return { sortedWatchlist: sorted, taggedCount: sorted.filter((s) => tagColors[s]).length };
  }, [watchlist, tagColors]);

  // Index of the first untagged row, when a divider should sit above it.
  const dividerAt = taggedCount > 0 && taggedCount < sortedWatchlist.length ? taggedCount : -1;

  return (
    <>
      <div className="flex flex-col h-full bg-[var(--bg-app)] border-r border-[var(--border-color)]">
        <div className="flex items-center justify-between px-3 py-2 border-b border-[var(--border-color)]">
          <span className="text-sm font-semibold text-[var(--text-primary)]">Watchlist</span>
          <button
            type="button"
            onClick={() => setSearchOpen(true)}
            aria-label="Add symbols"
            aria-haspopup="dialog"
            title="Add symbols"
            className="w-8 h-8 flex items-center justify-center rounded border border-[var(--border-color-softer)] bg-[var(--bg-panel)] text-[var(--text-secondary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent-foreground)] hover:bg-[var(--accent)]"
          >
            <PlusIcon />
          </button>
        </div>

        {/* Market tabs */}
        <div className="flex gap-1 p-2 border-b border-[var(--border-color)]">
          {MARKETS.map((m) => (
            <button
              key={m}
              onClick={() => setMarket(m)}
              className={`flex-1 py-1 rounded text-xs capitalize font-medium transition-colors ${
                activeMarket === m
                  ? 'bg-[var(--accent)] text-[var(--accent-foreground)]'
                  : 'text-[var(--text-muted)] hover:bg-[var(--bg-hover)]'
              }`}
            >
              {m}
            </button>
          ))}
        </div>

        {activeMarket === 'crypto' ? (
          <div className="flex-1 overflow-y-auto">
            {sortedWatchlist.length === 0 && (
              <div className="px-3 py-4 text-xs text-[var(--text-muted)]">Your watchlist is empty. Add a symbol to get started.</div>
            )}
            {sortedWatchlist.map((sym, idx) => {
              const exchange = getExchange(sym);
              return (
                <Fragment key={sym}>
                  {idx === dividerAt && (
                    <div role="separator" className="mx-3 border-t border-[var(--border-color)]" />
                  )}
                  <div
                    className={`group w-full min-w-0 flex items-center gap-2 px-2 py-1.5 text-sm font-mono transition-colors border-l-2 ${
                      activeSymbol === sym
                        ? 'bg-[var(--accent)] text-[var(--accent-foreground)] border-[var(--accent)]'
                        : 'text-[var(--text-secondary)] hover:bg-[var(--bg-panel)] border-transparent'
                    }`}
                  >
                    <CoinTagFlag symbol={sym} />
                    <button
                      type="button"
                      onClick={() => { setActiveSymbol(sym); onSymbolSelect?.(); }}
                      className="flex flex-1 min-w-0 items-center gap-1.5 text-left"
                    >
                      <CoinIcon symbol={sym} size={18} />
                      <span className="min-w-0 flex-1 truncate" title={sym}>{visibleSymbol(sym)}</span>
                      {exchange && <ExchangeBadge exchange={exchange} />}
                    </button>
                  </div>
                </Fragment>
              );
            })}
          </div>
        ) : (
          <div className="flex-1 flex items-center justify-center">
            <div className="text-center">
              <div className="text-[var(--text-muted)] text-sm capitalize font-medium mb-1">{activeMarket}</div>
              <div className="text-[var(--text-muted)] text-xs">Coming Soon</div>
            </div>
          </div>
        )}
      </div>
      {searchOpen && (
        <SymbolSearchModal
          onClose={() => setSearchOpen(false)}
          onSymbolSelect={onSymbolSelect}
        />
      )}
    </>
  );
}
