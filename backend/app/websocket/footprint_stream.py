import asyncio
import json
import logging
from collections import deque
from typing import TypedDict

import aiohttp
import websockets
from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from app.market import mexc_markets
from app.market.binance_markets import (
    AGG_TRADES_URL,
    INTERVALS,
    WS_BASE,
    Market,
    get_tick_size,
    parse_symbol,
)

logger = logging.getLogger(__name__)
router = APIRouter()

_PAGE_SIZE = 1000
_HISTORY_LIMIT = 5000


class AggregatedTrade(TypedDict):
    id: int
    t: int
    p: str
    q: str
    m: bool


def _trade_signature(trade: dict[str, int | str | bool]) -> tuple[int, str, str, bool]:
    return (
        int(trade["t"]),
        str(trade["p"]),
        str(trade["q"]),
        bool(trade["m"]),
    )


async def _relay_mexc_trades(
    ws: WebSocket,
    market: Market,
    raw: str,
    tick_size: str,
) -> None:
    timeout = aiohttp.ClientTimeout(total=10)
    seen: set[tuple[int, str, str, bool]] = set()
    seen_order: deque[tuple[int, str, str, bool]] = deque()
    next_id = 0

    def remember(signature: tuple[int, str, str, bool]) -> bool:
        if signature in seen:
            return False
        seen.add(signature)
        seen_order.append(signature)
        if len(seen_order) > 10_000:
            seen.discard(seen_order.popleft())
        return True

    async with aiohttp.ClientSession(timeout=timeout) as session:
        history = await mexc_markets.fetch_recent_trades(session, market, raw)
        trades: list[AggregatedTrade] = []
        for trade in history:
            signature = _trade_signature(trade)
            remember(signature)
            trades.append({
                "id": next_id,
                "t": int(trade["t"]),
                "p": str(trade["p"]),
                "q": str(trade["q"]),
                "m": bool(trade["m"]),
            })
            next_id += 1
        await ws.send_json({
            "type": "historical",
            "tickSize": tick_size,
            "trades": trades,
        })

        while True:
            await asyncio.sleep(2)
            latest = await mexc_markets.fetch_recent_trades(session, market, raw)
            for trade in latest:
                signature = _trade_signature(trade)
                if not remember(signature):
                    continue
                await ws.send_json({
                    "type": "trade",
                    "trade": {
                        "id": next_id,
                        "t": int(trade["t"]),
                        "p": str(trade["p"]),
                        "q": str(trade["q"]),
                        "m": bool(trade["m"]),
                    },
                })
                next_id += 1


async def _fetch_recent_trades(
    session: aiohttp.ClientSession,
    market: Market,
    raw: str,
) -> list[AggregatedTrade]:
    trades_by_id: dict[int, AggregatedTrade] = {}
    end_time: int | None = None

    while len(trades_by_id) < _HISTORY_LIMIT:
        limit = min(_PAGE_SIZE, _HISTORY_LIMIT - len(trades_by_id))
        params: dict[str, int | str] = {"symbol": raw, "limit": limit}
        if end_time is not None:
            params["endTime"] = end_time

        async with session.get(AGG_TRADES_URL[market], params=params) as response:
            response.raise_for_status()
            rows = await response.json()

        if not rows:
            break

        for row in rows:
            trade_id = int(row["a"])
            trades_by_id[trade_id] = {
                "id": trade_id,
                "t": int(row["T"]),
                "p": row["p"],
                "q": row["q"],
                "m": bool(row["m"]),
            }

        oldest_time = min(int(row["T"]) for row in rows)
        next_end_time = oldest_time - 1
        if len(rows) < limit or next_end_time < 0 or next_end_time == end_time:
            break
        end_time = next_end_time

    return [trades_by_id[trade_id] for trade_id in sorted(trades_by_id)]


async def _queue_live_trades(
    exchange_ws: websockets.WebSocketClientProtocol,
    queue: asyncio.Queue[AggregatedTrade],
) -> None:
    async for raw_message in exchange_ws:
        data = json.loads(raw_message)
        await queue.put({
            "id": int(data["a"]),
            "t": int(data["T"]),
            "p": data["p"],
            "q": data["q"],
            "m": bool(data["m"]),
        })


@router.websocket("/ws/footprint/{symbol}/{interval}")
async def footprint_stream(ws: WebSocket, symbol: str, interval: str):
    await ws.accept()
    try:
        exchange, market, raw = parse_symbol(symbol)
    except ValueError:
        await ws.send_json({"type": "error", "message": "Invalid symbol"})
        await ws.close(code=1008)
        return

    supported_intervals = (
        INTERVALS[market] if exchange == "binance" else mexc_markets.INTERVALS[market]
    )
    if interval not in supported_intervals:
        await ws.send_json({"type": "error", "message": "Invalid interval"})
        await ws.close(code=1008)
        return

    try:
        tick_size = (
            await get_tick_size(market, raw)
            if exchange == "binance"
            else await mexc_markets.get_tick_size(market, raw)
        )
        if not tick_size:
            await ws.send_json({"type": "error", "message": f"{exchange.upper()} tick size is unavailable for this symbol"})
            await ws.close(code=1011)
            return

        if exchange == "mexc":
            await _relay_mexc_trades(ws, market, raw, tick_size)
            return

        stream_url = f"{WS_BASE[market]}/{raw.lower()}@aggTrade"
        queue: asyncio.Queue[AggregatedTrade] = asyncio.Queue(maxsize=20000)
        timeout = aiohttp.ClientTimeout(total=10)

        async with websockets.connect(stream_url) as exchange_ws:
            reader = asyncio.create_task(_queue_live_trades(exchange_ws, queue))
            try:
                async with aiohttp.ClientSession(timeout=timeout) as session:
                    history = await _fetch_recent_trades(session, market, raw)

                await ws.send_json({
                    "type": "historical",
                    "tickSize": tick_size,
                    "trades": history,
                })
                latest_id = history[-1]["id"] if history else -1

                while True:
                    next_trade = asyncio.create_task(queue.get())
                    done, _ = await asyncio.wait(
                        {next_trade, reader},
                        return_when=asyncio.FIRST_COMPLETED,
                    )
                    if reader in done:
                        next_trade.cancel()
                        await asyncio.gather(next_trade, return_exceptions=True)
                        reader.result()
                        await ws.send_json({
                            "type": "error",
                            "message": "Binance trade stream disconnected",
                        })
                        await ws.close(code=1011)
                        return

                    trade = next_trade.result()
                    if trade["id"] <= latest_id:
                        continue
                    latest_id = trade["id"]
                    await ws.send_json({"type": "trade", "trade": trade})
            finally:
                reader.cancel()
                await asyncio.gather(reader, return_exceptions=True)
    except WebSocketDisconnect:
        return
    except (
        aiohttp.ClientError,
        asyncio.TimeoutError,
        websockets.exceptions.WebSocketException,
        json.JSONDecodeError,
        KeyError,
        TypeError,
        ValueError,
    ) as exc:
        logger.warning("%s footprint feed failed for %s: %s", exchange.upper(), symbol, exc)
        try:
            await ws.send_json({"type": "error", "message": f"Unable to load {exchange.upper()} footprint data"})
            await ws.close(code=1011)
        except WebSocketDisconnect:
            return
