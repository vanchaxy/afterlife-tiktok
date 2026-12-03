import asyncio

import pytest

from afterlife_tiktok import app as app_mod
from afterlife_tiktok.gsi import Prefs, detect_game, evaluate_cs2_gsi, evaluate_dota_gsi

PREFS = Prefs()


def cs2(health=100, player_id="1", phase="live"):
    return {
        "provider": {"name": "Counter-Strike: Global Offensive", "appid": 730, "steamid": "1"},
        "map": {"phase": phase},
        "round": {"phase": "live"},
        "player": {"steamid": player_id, "state": {"health": health}},
    }


def dota(alive=True, state="DOTA_GAMERULES_STATE_GAME_IN_PROGRESS", respawn=0):
    return {
        "provider": {"name": "Dota 2", "appid": 570},
        "map": {"game_state": state},
        "hero": {"alive": alive, "respawn_seconds": respawn},
    }


def test_detect_game():
    assert detect_game(cs2()) == "CS2"
    assert detect_game(dota()) == "Dota 2"
    assert detect_game({"provider": {"appid": 1}}) is None


@pytest.mark.parametrize(
    ("payload", "expected"),
    [
        (cs2(), (False, "Alive in match", False)),
        (cs2(health=0), (True, "Dead", True)),
        (cs2(player_id="2"), (True, "Dead (spectating)", True)),
        (cs2(phase="gameover"), (True, "Main menu / Match over", False)),
        ({"provider": {"appid": 730}}, (True, "Main menu / Match over", False)),
    ],
)
def test_cs2(payload, expected):
    assert evaluate_cs2_gsi(payload, PREFS) == expected


@pytest.mark.parametrize(
    ("payload", "expected"),
    [
        (dota(), (False, "Alive in match", False)),
        (dota(alive=False, respawn=24), (True, "Dead (24s)", True)),
        (dota(alive=False, respawn=2147483646), (True, "Dead", True)),
        (dota(state="DOTA_GAMERULES_STATE_HERO_SELECTION"), (False, "Draft / Hero selection", False)),
        (dota(state="DOTA_GAMERULES_STATE_POST_GAME"), (True, "Post-game", False)),
        (dota(state="DOTA_GAMERULES_STATE_INIT"), (True, "Menu / Loading", False)),
        ({"provider": {"appid": 570}, "hero": {}}, (True, "Main menu", False)),
        (
            {"provider": {"appid": 570}, "map": {"game_state": "DOTA_GAMERULES_STATE_GAME_IN_PROGRESS"},
             "hero": {"team2": {}}},
            (True, "Spectating / No local hero", False),
        ),
    ],
)
def test_dota(payload, expected):
    assert evaluate_dota_gsi(payload, PREFS) == expected


@pytest.fixture
async def client(aiohttp_client, monkeypatch):
    monkeypatch.setattr(app_mod, "GSI_TIMEOUT_SECONDS", 1.5)
    return await aiohttp_client(app_mod.create_app())


async def recv_state(ws):
    while True:
        msg = await asyncio.wait_for(ws.receive_json(), 5)
        if msg["type"] == "state":
            return msg


async def test_requires_token(client):
    assert (await client.post("/gsi", json=cs2())).status == 400
    assert (await client.get("/ws")).status == 400
    assert (await client.post("/gsi?token=bad token!", json=cs2())).status == 400


async def test_auth_token_fallback(client):
    resp = await client.post("/gsi", json={**cs2(), "auth": {"token": "abc"}})
    assert resp.status == 200


async def test_flow(client):
    ws = await client.ws_connect("/ws?token=abc")
    snap = await recv_state(ws)
    assert snap["play"] is True and snap["game"] is None

    r = await client.post("/gsi?token=abc", json=cs2())
    assert r.status == 200 and await r.text() == "OK"
    assert await recv_state(ws) == {
        "type": "state", "play": False, "game": "CS2", "reason": "Alive in match", "is_death": False,
    }

    # Same verdict again: no broadcast. Then death: broadcast.
    await client.post("/gsi?token=abc", json=cs2())
    await client.post("/gsi?token=abc", json=cs2(health=0))
    msg = await recv_state(ws)
    assert msg["play"] is True and msg["is_death"] is True

    # Other tokens are isolated.
    await client.post("/gsi?token=other", json=dota())

    # Heartbeat stops -> game closed after timeout.
    msg = await recv_state(ws)
    assert msg == {"type": "state", "play": True, "game": None, "reason": "Game closed", "is_death": False}
    await ws.close()


async def test_config_reevaluates(client):
    ws = await client.ws_connect("/ws?token=cfg")
    await recv_state(ws)
    await client.post("/gsi?token=cfg", json=dota(state="DOTA_GAMERULES_STATE_HERO_SELECTION"))
    assert (await recv_state(ws))["play"] is False
    await ws.send_json({"type": "config", "dota_scroll_during_draft": True})
    msg = await recv_state(ws)
    assert msg["play"] is True and msg["game"] == "Dota 2"
    await ws.close()


async def test_bad_json_is_ok(client):
    r = await client.post("/gsi?token=abc", data=b"not json")
    assert r.status == 200


async def test_pages(client):
    assert (await client.get("/healthz")).status == 200
    assert (await client.get("/")).status == 200


@pytest.mark.parametrize(
    ("headers", "query", "lang"),
    [
        ({}, "", "en"),
        ({"Accept-Language": "uk-UA,uk;q=0.9,en;q=0.8"}, "", "uk"),
        ({"Accept-Language": "ru-RU,ru;q=0.9"}, "", "uk"),
        ({"Accept-Language": "en-US,en;q=0.9,uk;q=0.8"}, "", "en"),
        ({"Accept-Language": "de-DE,ru;q=0.7,en;q=0.5"}, "", "uk"),
        ({"Accept-Language": "en;q=0.5,uk;q=0.9"}, "", "uk"),
        ({"Accept-Language": "uk"}, "?lang=en", "en"),
        ({}, "?lang=uk", "uk"),
    ],
)
async def test_landing_language(client, headers, query, lang):
    resp = await client.get("/" + query, headers=headers)
    assert resp.status == 200
    assert resp.headers["Content-Language"] == lang
    assert f'<html lang="{lang}">' in await resp.text()


@pytest.mark.parametrize(
    "path", ["/favicon.ico", "/static/favicon-32.png", "/static/apple-touch-icon.png", "/static/logo.png"]
)
async def test_icons(client, path):
    resp = await client.get(path)
    assert resp.status == 200
    assert len(await resp.read()) > 100
