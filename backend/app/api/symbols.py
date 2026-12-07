import logging

from fastapi import APIRouter, HTTPException, Query
from app.market import binance_markets
from app.market import mexc_markets
from app.market.binance_markets import PERP_SUFFIX, parse_symbol
from app.market.providers.binance import BinanceProvider
from app.market.providers.forex import ForexProvider
from app.market.providers.stocks import StocksProvider

router = APIRouter(prefix="/symbols", tags=["symbols"])
logger = logging.getLogger(__name__)

_providers = {
    "crypto": BinanceProvider(),
    "forex": ForexProvider(),
    "stocks": StocksProvider(),
}


async def _crypto_symbols() -> list[str]:
    """Return exchange-qualified spot and perpetual listings for crypto search."""
    try:
        binance_spot = await binance_markets.get_symbols("spot")
    except Exception as exc:
        logger.warning("Binance spot search list unavailable: %s", exc)
        binance_spot = []
    try:
        binance_perp = await binance_markets.get_symbols("perp")
    except Exception as exc:
        logger.warning("Binance perpetual search list unavailable: %s", exc)
        binance_perp = []
    try:
        mexc_spot = await mexc_markets.get_symbols("spot")
    except Exception as exc:
        logger.warning("MEXC spot search list unavailable: %s", exc)
        mexc_spot = []
    try:
        mexc_perp = await mexc_markets.get_symbols("perp")
    except Exception as exc:
        logger.warning("MEXC perpetual search list unavailable: %s", exc)
        mexc_perp = []
    if not binance_spot and not binance_perp and not mexc_spot and not mexc_perp:
        raise HTTPException(status_code=502, detail="Symbol list unavailable")

    out: list[str] = []
    binance_perp_set = set(binance_perp)
    for s in binance_spot:
        out.append(s)
        if s in binance_perp_set:
            out.append(s + PERP_SUFFIX)
    binance_spot_set = set(binance_spot)
    out.extend(p + PERP_SUFFIX for p in binance_perp if p not in binance_spot_set)

    mexc_perp_set = set(mexc_perp)
    for s in mexc_spot:
        out.append(f"MEXC:{s}")
        if s in mexc_perp_set:
            out.append(f"MEXC:{s}{PERP_SUFFIX}")
    mexc_spot_set = set(mexc_spot)
    out.extend(f"MEXC:{p}{PERP_SUFFIX}" for p in mexc_perp if p not in mexc_spot_set)
    return out


@router.get("/search")
async def search_symbols(q: str = Query(..., min_length=1), market: str = Query("crypto")):
    if market not in _providers:
        raise HTTPException(status_code=400, detail="Unknown market")
    q_upper = q.strip().upper()
    if market != "crypto":
        all_symbols = await _providers[market].get_symbols()
        return {"results": [s for s in all_symbols if q_upper in s]}

    matches = [s for s in await _crypto_symbols() if q_upper in s]
    # Exact match first; the rest keep spot-then-its-.P order.
    if q_upper in matches:
        matches.remove(q_upper)
        matches.insert(0, q_upper)
    return {"results": matches}


@router.get("/info/{symbol}")
async def symbol_info(symbol: str):
    """Return market metadata for a Binance or exchange-qualified MEXC symbol."""
    try:
        exchange, market, raw = parse_symbol(symbol)
    except ValueError:
        raise HTTPException(status_code=400, detail="invalid symbol")
    try:
        if exchange == "mexc":
            tick = await mexc_markets.get_tick_size(market, raw)
        else:
            tick = await binance_markets.get_tick_size(market, raw)
    except Exception as exc:
        logger.warning("Symbol info lookup failed for %s: %s", symbol, exc)
        raise HTTPException(status_code=502, detail="Symbol info unavailable")
    if tick is None:
        raise HTTPException(status_code=404, detail="Unknown symbol")
    return {"symbol": symbol.upper(), "exchange": exchange, "market": market, "tick_size": tick}


@router.get("/ticker/{symbol}")
async def symbol_ticker(symbol: str):
    """Normalized 24-hour ticker for an exchange-qualified MEXC listing."""
    try:
        exchange, market, raw = parse_symbol(symbol)
    except ValueError:
        raise HTTPException(status_code=400, detail="invalid symbol")
    if exchange != "mexc":
        raise HTTPException(status_code=400, detail="ticker route is only for MEXC symbols")
    try:
        return await mexc_markets.fetch_ticker(market, raw)
    except Exception as exc:
        logger.warning("MEXC ticker lookup failed for %s: %s", symbol, exc)
        raise HTTPException(status_code=502, detail="MEXC ticker unavailable")
