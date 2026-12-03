<p align="center">
  <img src="server/afterlife_tiktok/static/logo.png" width="128" alt="Afterlife TikTok logo">
</p>

# Afterlife TikTok

Plays TikTok in a floating, always-on-top Document Picture-in-Picture window while you're **dead** in
**CS2** or **Dota 2**, and closes it / pauses when you respawn.

```
CS2 / Dota 2 ──GSI POST──▶ server (/gsi?token=…) ──WebSocket (/ws?token=…)──▶ Chrome extension
                                                                              └─ chrome.debugger drives the TikTok tab
```

Hosted at **https://tiktok.vnchx.com** (landing page + `/extension.zip`).

## For players

1. Download the extension from https://tiktok.vnchx.com (or the latest GitHub release), unzip it.
2. `chrome://extensions` → Developer mode → **Load unpacked** → pick the folder.
3. In the popup, **Download .cfg** for your game and move it from Downloads into the folder shown:
   - CS2: `…\Counter-Strike Global Offensive\game\csgo\cfg\`
   - Dota 2: `…\dota 2 beta\game\dota\cfg\gamestate_integration\`, and add `-gamestateintegration` to the launch options.
4. Run the game in **Borderless / Fullscreen Windowed**.
5. Log in to TikTok, click **Start**.

Each time the PiP opens, Chrome flashes a "started debugging this browser" bar for about half a second: the
extension attaches `chrome.debugger` only to open the PiP with a user gesture, then detaches. Everything else goes
through `chrome.scripting`. To hide the flash, start Chrome with `--silent-debugger-extension-api`.

PiP controls: **Keep** (don't auto-skip a long video / photo carousel), **⏸ Pause**, **Next ⏭**.
Videos ≤ 30 s skip when they loop, longer ones after 30 s; photo carousels after 15 s.

## Layout

| Path | What |
| --- | --- |
| `server/` | Python 3.11+ aiohttp server: `POST /gsi`, `GET /ws`, `/healthz`, `/`, `/extension.zip` |
| `extension/` | Chrome MV3 extension (`background.js`, `content.js`, `page_hack.js`, popup) |
| `Dockerfile` | Server image; bundles the zipped extension |

Server env: `HOST` (0.0.0.0), `PORT` (3000), `GSI_TIMEOUT_SECONDS` (15), `WS_PING_INTERVAL_SECONDS` (20),
`TOKEN_IDLE_TTL_SECONDS` (3600), `MAX_TOKENS` (10000), `LOG_LEVEL`.

State is in memory, keyed by token. After a restart clients reconnect and the next GSI post (≤ 5 s
heartbeat) restores it.

## Develop

```sh
cd server && uv run --extra dev pytest        # or: pip install -e '.[dev]' && pytest
uv run afterlife-tiktok                       # http://127.0.0.1:3000
```

Point the extension's *Server URL* (popup → Settings) at `http://127.0.0.1:3000`, then simulate the game:

```sh
# CS2 dead / alive
curl -XPOST 'localhost:3000/gsi?token=TOKEN' -d '{"provider":{"appid":730,"steamid":"1"},"map":{"phase":"live"},"player":{"steamid":"1","state":{"health":0}}}'
curl -XPOST 'localhost:3000/gsi?token=TOKEN' -d '{"provider":{"appid":730,"steamid":"1"},"map":{"phase":"live"},"player":{"steamid":"1","state":{"health":100}}}'
# Dota 2 dead
curl -XPOST 'localhost:3000/gsi?token=TOKEN' -d '{"provider":{"appid":570},"map":{"game_state":"DOTA_GAMERULES_STATE_GAME_IN_PROGRESS"},"hero":{"alive":false,"respawn_seconds":24}}'
```

Stop posting and the server falls back to "Game closed" after 15 s.

## Deploy

`.github/workflows/ci.yml` runs the tests, then on `main` pushes `ghcr.io/vanchaxy/afterlife-tiktok:<VERSION>.<run>`
and publishes a GitHub release with the extension zip. The homelab repo (`k8s/apps/afterlife-tiktok`) pins the
image by tag + digest, and Renovate opens the bump PR for each new version. Bump `VERSION` for a new minor.
