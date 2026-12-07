import asyncio
import json
import logging
from typing import TypedDict

import aiohttp
import websockets
from fastapi import APIRouter, WebSocket, WebSocketDisconnect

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
        market, raw = parse_symbol(symbol)
    except ValueError:
        await ws.send_json({"type": "error", "message": "Invalid symbol"})
        await ws.close(code=1008)
        return

    if interval not in INTERVALS[market]:
        await ws.send_json({"type": "error", "message": "Invalid interval"})
        await ws.close(code=1008)
        return

    try:
        tick_size = await get_tick_size(market, raw)
        if not tick_size:
            await ws.send_json({"type": "error", "message": "Binance tick size is unavailable for this symbol"})
            await ws.close(code=1011)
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
        logger.warning("Binance footprint feed failed for %s: %s", symbol, exc)
        try:
            await ws.send_json({"type": "error", "message": "Unable to load Binance footprint data"})
            await ws.close(code=1011)
        except WebSocketDisconnect:
            return
