"""Public MEXC spot and USDT perpetual market data."""
import asyncio
import logging
import time
from decimal import Decimal
from typing import Any

import aiohttp

from app.market.binance_markets import Market

logger = logging.getLogger(__name__)

SPOT_BASE_URL = "https://api.mexc.com"
CONTRACT_BASE_URL = "https://contract.mexc.com"

SPOT_INTERVALS = {
    "1m": "1m",
    "5m": "5m",
    "15m": "15m",
    "30m": "30m",
    "1h": "60m",
    "4h": "4h",
    "8h": "8h",
    "1d": "1d",
    "1w": "1W",
    "1M": "1M",
}
PERP_INTERVALS = {
    "1m": "Min1",
    "5m": "Min5",
    "15m": "Min15",
    "30m": "Min30",
    "1h": "Min60",
    "4h": "Hour4",
    "8h": "Hour8",
    "1d": "Day1",
    "1w": "Week1",
    "1M": "Month1",
}
INTERVALS = {
    "spot": frozenset(SPOT_INTERVALS),
    "perp": frozenset(PERP_INTERVALS),
}

_CACHE_TTL = 3600.0
_RETRY_AFTER_FAILURE = 60.0


def contract_symbol(raw: str) -> str:
    if not raw.endswith("USDT") or len(raw) <= 4:
        raise ValueError("MEXC perpetual symbols must be USDT contracts")
    return f"{raw[:-4]}_USDT"


def interval_duration_ms(interval: str) -> int:
    if interval.endswith("M"):
        return 30 * 24 * 60 * 60 * 1000
    amount = int(interval[:-1])
    unit = interval[-1]
    return amount * {
        "m": 60_000,
        "h": 3_600_000,
        "d": 86_400_000,
        "w": 604_800_000,
    }[unit]


def _spot_tick_size(symbol: dict[str, Any]) -> str:
    for market_filter in symbol.get("filters", []):
        if market_filter.get("filterType") == "PRICE_FILTER":
            tick = market_filter.get("tickSize")
            if tick:
                return str(tick)
    precision = int(symbol.get("quotePrecision") or 8)
    return format(Decimal(1).scaleb(-precision), "f")


class _SymbolCache:
    def __init__(self, market: Market):
        self.market = market
        self.symbols: list[str] = []
        self.tick_sizes: dict[str, str] = {}
        self.expires_at = 0.0
        self.lock = asyncio.Lock()

    async def get(self) -> "_SymbolCache":
        if time.monotonic() < self.expires_at:
            return self
        async with self.lock:
            if time.monotonic() < self.expires_at:
                return self
            try:
                timeout = aiohttp.ClientTimeout(total=15)
                async with aiohttp.ClientSession(timeout=timeout) as session:
                    if self.market == "spot":
                        async with session.get(f"{SPOT_BASE_URL}/api/v3/exchangeInfo") as response:
                            response.raise_for_status()
                            payload = await response.json()
                        rows = payload.get("symbols", [])
                    else:
                        async with session.get(f"{CONTRACT_BASE_URL}/api/v1/contract/detail") as response:
                            response.raise_for_status()
                            payload = await response.json()
                        if not payload.get("success"):
                            raise ValueError("MEXC contract list request failed")
                        rows = payload.get("data", [])

                symbols: list[str] = []
                ticks: dict[str, str] = {}
                for row in rows:
                    if row.get("quoteAsset", row.get("quoteCoin")) != "USDT":
                        continue
                    if self.market == "spot":
                        status = row.get("status")
                        if status not in ("ENABLED", "TRADING", 1, "1"):
                            continue
                        raw = row.get("symbol", "")
                        tick = _spot_tick_size(row)
                    else:
                        if row.get("state") not in (0, "0"):
                            continue
                        raw = str(row.get("symbol", "")).replace("_", "")
                        tick = str(row.get("priceUnit", ""))
                    if not raw.endswith("USDT") or not raw[:-4].isalnum():
                        continue
                    symbols.append(raw)
                    if tick:
                        ticks[raw] = tick

                self.symbols, self.tick_sizes = symbols, ticks
                self.expires_at = time.monotonic() + _CACHE_TTL
            except Exception as exc:
                logger.warning("MEXC %s market list refresh failed: %s", self.market, exc)
                self.expires_at = time.monotonic() + _RETRY_AFTER_FAILURE
                if not self.symbols:
                    raise
        return self


_caches = {"spot": _SymbolCache("spot"), "perp": _SymbolCache("perp")}


async def get_symbols(market: Market) -> list[str]:
    """Return cached active USDT symbols for the requested MEXC market."""
    return (await _caches[market].get()).symbols


async def get_tick_size(market: Market, raw: str) -> str | None:
    return (await _caches[market].get()).tick_sizes.get(raw)


async def fetch_klines(
    market: Market,
    raw: str,
    interval: str,
    limit: int,
    end_time: int | None = None,
    start_time: int | None = None,
) -> list[dict[str, int | float]]:
    interval_map = SPOT_INTERVALS if market == "spot" else PERP_INTERVALS
    if interval not in interval_map:
        raise ValueError("unsupported MEXC interval")

    timeout = aiohttp.ClientTimeout(total=10)
    async with aiohttp.ClientSession(timeout=timeout) as session:
        if market == "spot":
            params: dict[str, int | str] = {
                "symbol": raw,
                "interval": interval_map[interval],
                "limit": min(limit, 1000),
            }
            if start_time is not None:
                params["startTime"] = start_time
            if end_time is not None:
                params["endTime"] = end_time
            async with session.get(f"{SPOT_BASE_URL}/api/v3/klines", params=params) as response:
                response.raise_for_status()
                rows = await response.json()
            return [
                {
                    "t": int(row[0]),
                    "o": float(row[1]),
                    "h": float(row[2]),
                    "l": float(row[3]),
                    "c": float(row[4]),
                    "v": float(row[5]),
                }
                for row in rows
            ]

        params = {"interval": interval_map[interval]}
        if start_time is not None:
            params["start"] = start_time // 1000
        if end_time is not None:
            params["end"] = end_time // 1000
        async with session.get(
            f"{CONTRACT_BASE_URL}/api/v1/contract/kline/{contract_symbol(raw)}",
            params=params,
        ) as response:
            response.raise_for_status()
            payload = await response.json()
        if not payload.get("success"):
            raise ValueError("MEXC perpetual candle request failed")
        data = payload.get("data") or {}
        times = data.get("time", [])
        return [
            {
                "t": int(times[index]) * 1000,
                "o": float(data["open"][index]),
                "h": float(data["high"][index]),
                "l": float(data["low"][index]),
                "c": float(data["close"][index]),
                "v": float(data["vol"][index]),
            }
            for index in range(len(times))
        ]


async def fetch_ticker(market: Market, raw: str) -> dict[str, str]:
    timeout = aiohttp.ClientTimeout(total=10)
    async with aiohttp.ClientSession(timeout=timeout) as session:
        if market == "spot":
            async with session.get(
                f"{SPOT_BASE_URL}/api/v3/ticker/24hr",
                params={"symbol": raw},
            ) as response:
                response.raise_for_status()
                ticker = await response.json()
            percent_change = float(ticker["priceChangePercent"]) * 100
            return {
                "lastPrice": str(ticker["lastPrice"]),
                "priceChange": str(ticker["priceChange"]),
                "priceChangePercent": str(percent_change),
                "highPrice": str(ticker["highPrice"]),
                "lowPrice": str(ticker["lowPrice"]),
                "volume": str(ticker["volume"]),
            }

        async with session.get(
            f"{CONTRACT_BASE_URL}/api/v1/contract/ticker",
            params={"symbol": contract_symbol(raw)},
        ) as response:
            response.raise_for_status()
            payload = await response.json()
        if not payload.get("success"):
            raise ValueError("MEXC perpetual ticker request failed")
        ticker = payload.get("data")
        if isinstance(ticker, list):
            ticker = next((item for item in ticker if item.get("symbol") == contract_symbol(raw)), None)
        if not isinstance(ticker, dict):
            raise ValueError("MEXC perpetual ticker response is invalid")
        return {
            "lastPrice": str(ticker["lastPrice"]),
            "priceChange": str(ticker["riseFallValue"]),
            "priceChangePercent": str(float(ticker["riseFallRate"]) * 100),
            "highPrice": str(ticker["high24Price"]),
            "lowPrice": str(ticker["lower24Price"]),
            "volume": str(ticker["volume24"]),
        }


async def fetch_recent_trades(
    session: aiohttp.ClientSession,
    market: Market,
    raw: str,
) -> list[dict[str, int | str | bool]]:
    if market == "spot":
        url = f"{SPOT_BASE_URL}/api/v3/aggTrades"
        params: dict[str, int | str] = {"symbol": raw, "limit": 1000}
    else:
        url = f"{CONTRACT_BASE_URL}/api/v1/contract/deals/{contract_symbol(raw)}"
        params = {"limit": 100}

    async with session.get(url, params=params) as response:
        response.raise_for_status()
        payload = await response.json()
    if market == "spot":
        rows = payload
    else:
        if not payload.get("success"):
            raise ValueError("MEXC perpetual trades request failed")
        rows = payload.get("data", [])
    trades: list[dict[str, int | str | bool]] = []
    for row in rows:
        if market == "spot":
            trades.append({
                "t": int(row["T"]),
                "p": str(row["p"]),
                "q": str(row["q"]),
                "m": bool(row["m"]),
            })
        else:
            trades.append({
                "t": int(row["t"]),
                "p": str(row["p"]),
                "q": str(row["v"]),
                "m": int(row["T"]) == 2,
            })
    return sorted(trades, key=lambda trade: int(trade["t"]))
