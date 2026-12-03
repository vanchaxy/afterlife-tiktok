"""Pure Game State Integration rules: payload in, (should_play, reason, is_death) out."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Literal

Game = Literal["CS2", "Dota 2"]
Verdict = tuple[bool, str, bool]

DOTA_DRAFT_STATES = frozenset(
    {
        "DOTA_GAMERULES_STATE_WAIT_FOR_PLAYERS_TO_LOAD",
        "DOTA_GAMERULES_STATE_CUSTOM_GAME_SETUP",
        "DOTA_GAMERULES_STATE_HERO_SELECTION",
        "DOTA_GAMERULES_STATE_STRATEGY_TIME",
        "DOTA_GAMERULES_STATE_TEAM_SHOWCASE",
    }
)
DOTA_MATCH_STATES = frozenset(
    {
        "DOTA_GAMERULES_STATE_PRE_GAME",
        "DOTA_GAMERULES_STATE_GAME_IN_PROGRESS",
    }
)


@dataclass
class Prefs:
    scroll_when_game_closed: bool = True
    scroll_in_main_menu: bool = True
    dota_scroll_during_draft: bool = False


def _dict(value: Any) -> dict:
    return value if isinstance(value, dict) else {}


def detect_game(payload: dict) -> Game | None:
    provider = _dict(payload.get("provider"))
    appid = provider.get("appid")
    name = str(provider.get("name") or "").lower()

    if appid == 570 or "dota" in name or "hero" in payload:
        return "Dota 2"
    if appid == 730 or "counter-strike" in name or "round" in payload:
        return "CS2"
    return None


def evaluate_cs2_gsi(payload: dict, prefs: Prefs) -> Verdict:
    map_info = payload.get("map")
    if not map_info or _dict(map_info).get("phase") == "gameover":
        return (prefs.scroll_in_main_menu, "Main menu / Match over", False)

    provider_id = _dict(payload.get("provider")).get("steamid")
    player = _dict(payload.get("player"))
    player_id = player.get("steamid")
    if not provider_id or not player_id:
        return (prefs.scroll_in_main_menu, "Loading / Menu", False)

    if player_id != provider_id:
        return (True, "Dead (spectating)", True)

    health = _dict(player.get("state")).get("health", 0)
    if not isinstance(health, (int, float)) or health <= 0:
        return (True, "Dead", True)

    return (False, "Alive in match", False)


def evaluate_dota_gsi(payload: dict, prefs: Prefs) -> Verdict:
    map_info = payload.get("map")
    if not map_info:
        return (prefs.scroll_in_main_menu, "Main menu", False)

    game_state = _dict(map_info).get("game_state", "")
    if game_state == "DOTA_GAMERULES_STATE_POST_GAME":
        return (prefs.scroll_in_main_menu, "Post-game", False)
    if game_state in DOTA_DRAFT_STATES:
        return (prefs.dota_scroll_during_draft, "Draft / Hero selection", False)
    if game_state not in DOTA_MATCH_STATES:
        return (prefs.scroll_in_main_menu, "Menu / Loading", False)

    # Spectating / replays nest heroes under team2/team3, so there's no top-level "alive".
    hero = _dict(payload.get("hero"))
    if "alive" not in hero:
        return (prefs.scroll_in_main_menu, "Spectating / No local hero", False)

    if hero.get("alive") is True:
        return (False, "Alive in match", False)

    respawn = hero.get("respawn_seconds")
    # Dota reports 2^31-2 when there's no respawn timer.
    if isinstance(respawn, (int, float)) and 0 < respawn < 3600:
        return (True, f"Dead ({int(respawn)}s)", True)
    return (True, "Dead", True)


def evaluate(game: Game, payload: dict, prefs: Prefs) -> Verdict:
    if game == "Dota 2":
        return evaluate_dota_gsi(payload, prefs)
    return evaluate_cs2_gsi(payload, prefs)
