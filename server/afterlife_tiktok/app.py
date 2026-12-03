"""aiohttp server: Valve GSI in over HTTP POST, play/pause state out over WebSocket."""

from __future__ import annotations

import asyncio
import contextlib
import json
import logging
import os
import re
import time
from dataclasses import dataclass, field
from pathlib import Path

from aiohttp import WSMsgType, web

from .gsi import Game, Prefs, detect_game, evaluate

log = logging.getLogger("afterlife_tiktok")

HOST = os.environ.get("HOST", "0.0.0.0")
PORT = int(os.environ.get("PORT", "3000"))
GSI_TIMEOUT_SECONDS = float(os.environ.get("GSI_TIMEOUT_SECONDS", "15.0"))
WS_PING_INTERVAL_SECONDS = float(os.environ.get("WS_PING_INTERVAL_SECONDS", "20.0"))
# Tokens with no sockets and no GSI for this long are dropped from memory.
TOKEN_IDLE_TTL_SECONDS = float(os.environ.get("TOKEN_IDLE_TTL_SECONDS", "3600"))
MAX_TOKENS = int(os.environ.get("MAX_TOKENS", "10000"))
EXTENSION_ZIP = Path(os.environ.get("EXTENSION_ZIP", "/app/extension.zip"))
STATIC_DIR = Path(__file__).parent / "static"

TOKEN_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
PREF_KEYS = ("scroll_when_game_closed", "scroll_in_main_menu", "dota_scroll_during_draft")



@dataclass
class TokenState:
    prefs: Prefs = field(default_factory=Prefs)
    sockets: set[web.WebSocketResponse] = field(default_factory=set)
    active_game: Game | None = None
    last_gsi_time: float = 0.0
    last_payload: dict | None = None
    should_play: bool = True
    last_reason: str = "Waiting for game"
    is_death: bool = False
    last_seen: float = field(default_factory=time.monotonic)

    def message(self) -> dict:
        return {
            "type": "state",
            "play": self.should_play,
            "game": self.active_game,
            "reason": self.last_reason,
            "is_death": self.is_death,
        }


class Hub:
    def __init__(self) -> None:
        self.tokens: dict[str, TokenState] = {}

    def get(self, token: str) -> TokenState | None:
        st = self.tokens.get(token)
        if st is None:
            if len(self.tokens) >= MAX_TOKENS:
                return None
            st = self.tokens[token] = TokenState()
            st.should_play = st.prefs.scroll_when_game_closed
        st.last_seen = time.monotonic()
        return st

    async def broadcast(self, st: TokenState) -> None:
        msg = st.message()
        for ws in list(st.sockets):
            try:
                await ws.send_json(msg)
            except Exception:  # noqa: BLE001 - a dead socket must not break the others
                st.sockets.discard(ws)

    def apply(self, st: TokenState, play: bool, game: Game | None, reason: str, is_death: bool) -> bool:
        """Store a verdict; return True if clients need to hear about it."""
        changed = play != st.should_play or game != st.active_game
        st.should_play, st.active_game, st.last_reason, st.is_death = play, game, reason, is_death
        return changed

    def reevaluate(self, st: TokenState) -> bool:
        if st.active_game and st.last_payload is not None:
            play, reason, death = evaluate(st.active_game, st.last_payload, st.prefs)
            return self.apply(st, play, st.active_game, reason, death)
        return self.apply(st, st.prefs.scroll_when_game_closed, None, st.last_reason, False)


HUB_KEY = web.AppKey("hub", Hub)


def _token(request: web.Request, payload: dict | None = None) -> str | None:
    token = request.query.get("token", "").strip()
    if not token and isinstance(payload, dict):
        auth = payload.get("auth")
        if isinstance(auth, dict):
            token = str(auth.get("token") or "").strip()
    return token if TOKEN_RE.match(token) else None


async def handle_gsi(request: web.Request) -> web.Response:
    hub: Hub = request.app[HUB_KEY]
    try:
        payload = await request.json()
    except (json.JSONDecodeError, UnicodeDecodeError, ValueError):
        payload = None
    if not isinstance(payload, dict):
        payload = None

    token = _token(request, payload)
    if not token:
        return web.Response(status=400, text="missing or invalid token")
    if payload is None:
        return web.Response(text="OK")

    game = detect_game(payload)
    if not game:
        return web.Response(text="OK")

    st = hub.get(token)
    if st is None:
        return web.Response(status=503, text="too many tokens")

    st.last_gsi_time = time.monotonic()
    st.last_payload = payload
    play, reason, death = evaluate(game, payload, st.prefs)
    if hub.apply(st, play, game, reason, death):
        log.info("%s… %s: %s -> %s", token[:4], game, reason, "play" if play else "pause")
        await hub.broadcast(st)
    return web.Response(text="OK")


async def handle_ws(request: web.Request) -> web.StreamResponse:
    hub: Hub = request.app[HUB_KEY]
    token = _token(request)
    if not token:
        return web.Response(status=400, text="missing or invalid token")
    st = hub.get(token)
    if st is None:
        return web.Response(status=503, text="too many tokens")

    ws = web.WebSocketResponse(max_msg_size=64 * 1024)
    await ws.prepare(request)
    st.sockets.add(ws)
    log.info("%s… ws connected (%d)", token[:4], len(st.sockets))
    try:
        await ws.send_json(st.message())
        async for msg in ws:
            if msg.type != WSMsgType.TEXT:
                continue
            try:
                data = json.loads(msg.data)
            except json.JSONDecodeError:
                continue
            if not isinstance(data, dict) or data.get("type") != "config":
                continue
            for key in PREF_KEYS:
                if isinstance(data.get(key), bool):
                    setattr(st.prefs, key, data[key])
            if hub.reevaluate(st):
                await hub.broadcast(st)
    finally:
        st.sockets.discard(ws)
        st.last_seen = time.monotonic()
        log.info("%s… ws disconnected (%d)", token[:4], len(st.sockets))
    return ws


def page_lang(request: web.Request) -> str:
    """Ukrainian for ?lang=uk, or when the browser prefers Ukrainian/Russian over English."""
    forced = request.query.get("lang", "").lower()
    if forced in ("uk", "en"):
        return forced
    prefs = []
    for i, part in enumerate(request.headers.get("Accept-Language", "").split(",")):
        tag, _, params = part.strip().partition(";")
        try:
            q = float(params.strip()[2:]) if params.strip().startswith("q=") else 1.0
        except ValueError:
            q = 0.0
        if tag and q > 0:
            prefs.append((-q, i, tag.strip().lower()))
    for _, _, tag in sorted(prefs):
        primary = tag.split("-")[0]
        if primary in ("uk", "ua", "ru"):
            return "uk"
        if primary == "en":
            return "en"
    return "en"


async def handle_index(request: web.Request) -> web.Response:
    lang = page_lang(request)
    page = "index.uk.html" if lang == "uk" else "index.html"
    return web.FileResponse(STATIC_DIR / page, headers={"Vary": "Accept-Language", "Content-Language": lang})


async def handle_extension(_: web.Request) -> web.StreamResponse:
    if not EXTENSION_ZIP.is_file():
        raise web.HTTPNotFound(text="extension.zip not bundled in this build")
    return web.FileResponse(
        EXTENSION_ZIP,
        headers={"Content-Disposition": 'attachment; filename="afterlife-tiktok-extension.zip"'},
    )


async def handle_favicon(_: web.Request) -> web.FileResponse:
    return web.FileResponse(STATIC_DIR / "favicon.ico", headers={"Cache-Control": "public, max-age=86400"})


async def handle_health(_: web.Request) -> web.Response:
    return web.Response(text="ok")


async def timeout_loop(app: web.Application) -> None:
    hub: Hub = app[HUB_KEY]
    while True:
        await asyncio.sleep(1.0)
        now = time.monotonic()
        for token, st in list(hub.tokens.items()):
            if st.active_game is not None and now - st.last_gsi_time > GSI_TIMEOUT_SECONDS:
                st.last_payload = None
                hub.apply(st, st.prefs.scroll_when_game_closed, None, "Game closed", False)
                log.info("%s… game closed (GSI timeout)", token[:4])
                await hub.broadcast(st)
            elif not st.sockets and st.active_game is None and now - st.last_seen > TOKEN_IDLE_TTL_SECONDS:
                del hub.tokens[token]


async def ping_loop(app: web.Application) -> None:
    hub: Hub = app[HUB_KEY]
    while True:
        await asyncio.sleep(WS_PING_INTERVAL_SECONDS)
        for st in list(hub.tokens.values()):
            for ws in list(st.sockets):
                try:
                    await ws.send_json({"type": "ping"})
                except Exception:  # noqa: BLE001
                    st.sockets.discard(ws)


async def _background(app: web.Application):
    tasks = [asyncio.create_task(timeout_loop(app)), asyncio.create_task(ping_loop(app))]
    yield
    for t in tasks:
        t.cancel()
    for t in tasks:
        with contextlib.suppress(asyncio.CancelledError):
            await t


async def _close_sockets(app: web.Application) -> None:
    for st in app[HUB_KEY].tokens.values():
        for ws in list(st.sockets):
            await ws.close()


def create_app() -> web.Application:
    app = web.Application(client_max_size=1024 * 1024)
    app[HUB_KEY] = Hub()
    app.router.add_get("/", handle_index)
    app.router.add_get("/healthz", handle_health)
    app.router.add_get("/extension.zip", handle_extension)
    app.router.add_get("/favicon.ico", handle_favicon)
    app.router.add_static("/static", STATIC_DIR)
    app.router.add_post("/gsi", handle_gsi)
    app.router.add_get("/ws", handle_ws)
    app.cleanup_ctx.append(_background)
    app.on_shutdown.append(_close_sockets)
    return app


def main() -> None:
    logging.basicConfig(level=os.environ.get("LOG_LEVEL", "INFO"), format="%(asctime)s %(levelname)s %(message)s")
    # Access logs would print every token in the GSI query string, several times a second.
    web.run_app(create_app(), host=HOST, port=PORT, access_log=None)


if __name__ == "__main__":
    main()
