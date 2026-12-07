import asyncio
import json
import logging
import time
import aiohttp
import websockets
from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from app.market import mexc_markets
from app.market.binance_markets import (
    INTERVALS,
    KLINES_URL,
    WS_BASE,
    Exchange,
    Market,
    display_symbol,
    parse_symbol,
)

router = APIRouter()
logger = logging.getLogger(__name__)

_INITIAL_HISTORY_LIMIT = 5000


async def _fetch_klines(
    exchange: Exchange,
    market: Market,
    raw: str,
    display: str,
    interval: str,
    limit: int = 1000,
    end_time: int | None = None,
    start_time: int | None = None,
) -> list[dict]:
    if exchange == "mexc":
        if market == "spot" and end_time is not None and start_time is None:
            start_time = end_time - mexc_markets.interval_duration_ms(interval) * limit
        rows = await mexc_markets.fetch_klines(
            market, raw, interval, limit, end_time=end_time, start_time=start_time
        )
        return [
            {"symbol": display, **row, "interval": interval}
            for row in rows
        ]

    params = {"symbol": raw, "interval": interval, "limit": limit}
    if end_time is not None:
        params["endTime"] = end_time
    timeout = aiohttp.ClientTimeout(total=10)
    async with aiohttp.ClientSession(timeout=timeout) as session:
        async with session.get(KLINES_URL[market], params=params) as resp:
            resp.raise_for_status()
            rows = await resp.json()
    return [
        {
            "symbol": display,
            "t": row[0],
            "o": float(row[1]),
            "h": float(row[2]),
            "l": float(row[3]),
            "c": float(row[4]),
            "v": float(row[5]),
            "interval": interval,
        }
        for row in rows
    ]


async def _fetch_recent_klines(
    exchange: Exchange, market: Market, raw: str, display: str, interval: str, limit: int
) -> list[dict]:
    candles: list[dict] = []
    end_time: int | None = None
    if exchange == "mexc" and market == "spot":
        page_size = 500
    elif exchange == "mexc" and market == "perp":
        page_size = 2000
    else:
        page_size = 1000

    while len(candles) < limit:
        page_limit = min(page_size, limit - len(candles))
        response = await _fetch_klines(
            exchange, market, raw, display, interval, page_limit, end_time
        )
        if not response:
            break
        response.sort(key=lambda candle: candle["t"])

        page = [
            candle for candle in response
            if not candles or candle["t"] < candles[0]["t"]
        ]
        if not page:
            break

        candles = page + candles
        if len(response) < page_limit and not (exchange == "mexc" and market == "spot"):
            break

        next_end_time = response[0]["t"] - 1
        if end_time is not None and next_end_time >= end_time:
            break
        end_time = next_end_time

    return candles[-limit:]


@router.websocket("/ws/candles/{symbol}/{interval}")
async def candle_stream(ws: WebSocket, symbol: str, interval: str):
    await ws.accept()

    try:
        exchange, market, raw = parse_symbol(symbol)
    except ValueError:
        await ws.send_json({"type": "error", "message": "invalid symbol"})
        await ws.close(code=1008)
        return
    supported_intervals = (
        INTERVALS[market] if exchange == "binance" else mexc_markets.INTERVALS[market]
    )
    if interval not in supported_intervals:
        await ws.send_json({"type": "error", "message": "invalid interval"})
        await ws.close(code=1008)
        return
    display = display_symbol(exchange, market, raw)

    try:
        historical = await _fetch_recent_klines(
            exchange, market, raw, display, interval, _INITIAL_HISTORY_LIMIT
        )
        await ws.send_json({"type": "historical", "candles": historical})
    except Exception as exc:
        await ws.send_json({"type": "error", "message": str(exc)})
        await ws.close(code=1011)
        return

    async def relay_live():
        """Forward exchange updates; MEXC candles are refreshed over its REST API."""
        if exchange == "mexc":
            duration = mexc_markets.interval_duration_ms(interval)
            while True:
                end_time = int(time.time() * 1000)
                try:
                    rows = await _fetch_klines(
                        exchange,
                        market,
                        raw,
                        display,
                        interval,
                        10,
                        end_time=end_time,
                        start_time=max(0, end_time - duration * 3),
                    )
                except Exception as exc:
                    logger.warning("MEXC live candle refresh failed for %s: %s", display, exc)
                    await ws.send_json({"type": "error", "message": "MEXC live candle refresh failed"})
                    await ws.close(code=1011)
                    return
                if rows:
                    rows.sort(key=lambda candle: candle["t"])
                    await ws.send_json({"type": "update", "candle": rows[-1]})
                await asyncio.sleep(2)

        binance_url = f"{WS_BASE[market]}/{raw.lower()}@kline_{interval}"
        async with websockets.connect(binance_url) as bws:
            async for raw_msg in bws:
                k = json.loads(raw_msg)["k"]
                await ws.send_json({
                    "type": "update",
                    "candle": {
                        "symbol": display, "t": k["t"],
                        "o": float(k["o"]), "h": float(k["h"]),
                        "l": float(k["l"]), "c": float(k["c"]),
                        "v": float(k["v"]), "interval": interval,
                    },
                })

    async def handle_requests():
        """Client asks for older candles (scroll-back pagination) via {"type": "loadMore", "before": <ms>}."""
        while True:
            msg = await ws.receive_json()
            if msg.get("type") != "loadMore":
                continue
            before = msg.get("before")
            if not isinstance(before, (int, float)):
                continue
            try:
                older = await _fetch_klines(
                    exchange,
                    market,
                    raw,
                    display,
                    interval,
                    2000 if exchange == "mexc" and market == "perp" else 1000,
                    end_time=int(before) - 1,
                )
            except Exception:
                older = []
            await ws.send_json({"type": "historical_prepend", "candles": older})

    # Run the live relay and the client's loadMore requests concurrently;
    # whichever ends first (usually a disconnect) tears both down.
    tasks = [asyncio.create_task(relay_live()), asyncio.create_task(handle_requests())]
    try:
        done, pending = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
        for t in pending:
            t.cancel()
        await asyncio.gather(*pending, return_exceptions=True)
        for t in done:
            t.exception()  # retrieve to avoid "exception never retrieved" warnings
    except (WebSocketDisconnect, Exception):
        pass
