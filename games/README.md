# Games server (optional)

[re]tuned's Games section streams games from your own server to the TV with [Moonlight](https://moonlight-stream.org/), using [Wolf (Games on Whales)](https://games-on-whales.github.io/wolf/) and RetroArch.

**No games, ROMs or BIOS files are included - bring your own.**

- `docker-compose.yml` - Wolf on a Linux host with an NVIDIA GPU (host networking).
- `startup-app.sh` - launches each game in RetroArch with gamepad mappings and easy-mode arcade settings.
- `gen-wolf-apps.py` - builds Wolf's app list from your `library.json` (set `RETUNED_HUB` to your hub's address for cover art).
- `wolf-bridge.py` + `wolf-bridge.service` - a small LAN HTTP front for Wolf's API that the hub uses to start/stop games and wake a gaming PC. Set `BRIDGE_ALLOW` to your hub's IP.
- `lm-quit.py` - hold the PS / Guide button for 1.5 s to quit a game.

Hub settings: `GAMES_SERVER_HOST`, `GAMES_LIBRARY` (path to `library.json`), and optionally `GAMES_PC_HOST` / `GAMES_PC_MACS` / `APOLLO_USER` / `APOLLO_PASS` for a Windows gaming PC running Apollo.
