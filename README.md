# [re]tuned.

**Your home entertainment hub.** Press HOME for your films, live TV and smart home - turn an Android TV / Google TV box into a TV you control.

[re]tuned is a sideloaded home screen for Android TV, fed by a small self-hosted hub that runs in Docker on your home server. It brings the things you already run - your media server, live TV tuner, Home Assistant, cameras and doorbell, game streaming and your own request stack - onto one cinematic, remote-first screen.

**Website and setup guide:** https://retuned-tv.github.io/retuned/ · [Setup guide](https://retuned-tv.github.io/retuned/setup.html)

## What's in the box

| Folder | What it is |
|---|---|
| `hub/` | The hub: Node API (`app/`), the TV screens (`web/`, Vite + TypeScript), example room config (`config/`), `docker-compose.yml` and `.env.example` |
| `android/` | The Android TV app (`tv.retuned.app`): HOME button, pop-ups over other apps, players, self-update |
| `transcoder/` | HDHomeRun → low-latency HLS for live TV and recordings |
| `games/` | Optional games server (Wolf / Moonlight / RetroArch) |
| `website/` | This project's website |

## Quick start

```bash
git clone https://github.com/retuned-tv/retuned.git
cd retuned/hub && cp .env.example .env    # fill in what you use - blank = off
docker compose up -d --build
```

Then put the TV app on your Android TV / Google TV box. Download [`retuned-tv.apk`](https://github.com/retuned-tv/retuned/releases/latest/download/retuned-tv.apk) from the latest release and install it:

```bash
adb connect <tv-ip>:5555
adb install retuned-tv.apk
adb shell am start -n tv.retuned.app/.MainActivity
```

That opens [re]tuned on the TV. On first start it finds your hub on the network (or you type its address) and asks which room the TV is in. Prefer to build it yourself? `cd android && ./build-apk.sh` builds the same app from source.

Then follow [Make it HOME](https://retuned-tv.github.io/retuned/setup.html#home) to hand it the HOME button.

**Setting it up with an AI assistant?** Give it [`ai.setup.guide.md`](ai.setup.guide.md) - a step-by-step brief written for Claude, ChatGPT and other agents.

## Features

Continue in one press (Plex) · Live TV with a proper guide (HDHomeRun, XMLTV or UK Freeview) · Doorbell over anything (UniFi Protect) with microphone talk-back · Home Assistant tiles and Cinema mode · Games (Moonlight) · Find & request (your own Radarr/Sonarr) · Seasonal themes · Your box, your name.

Add-ons ship switched off: a 24/7 film channel, recommendations, trending, coming soon, radio, Apple Music, podcasts, WeatherKit, status strip, TV input switching, Ring, live TV picture-in-picture, delivery tracker.

## What you bring

- An Android TV or Google TV box (Android 11 or newer)
- A home server running Docker
- Optional: a media server, Home Assistant and cameras, a TV tuner, your own media-request stack

No content, ROMs, indexers or download clients are included.

## Support

There is no support desk. It's a tool, not a service - fork it, change it, make it yours.

## Licence

GPL-3.0 - see [LICENSE](LICENSE). You may use, change and share it, including commercially, but anything you distribute must ship with its full source under the same licence.

The name and logo are not covered by the licence - see [TRADEMARKS.md](TRADEMARKS.md).
