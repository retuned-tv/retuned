# [re]tuned - setup guide for AI assistants

You are helping a person install [re]tuned: a self-hosted home screen for Android TV / Google TV. Follow this file in order. Ask the person for anything marked **ASK**; never guess IPs, tokens or passwords. Confirm before any step that changes their TV, and keep every change undoable.

Human-readable version of this guide: https://retuned-tv.github.io/retuned/setup.html

## 0. Ground rules

- **Never disable or uninstall the stock launcher** (`com.google.android.apps.tv.launcherx` on Google TV). On some boxes that forces a factory reset. [re]tuned sits on top of it.
- Never unlock the bootloader or touch system partitions. Everything here uses normal adb permissions and is undone by uninstalling the app.
- Secrets (Plex token, API keys, Home Assistant token) go only in `hub/.env` on the person's server. Never echo them back, commit them, or paste them into chat logs.
- There is no support desk. If something in the code needs changing, help the person change it in their own copy.
- Nothing ships with content: no films, ROMs, BIOS files, indexers or download clients.

## 1. Gather what you need (ASK)

| Item | Example | Needed for |
|---|---|---|
| Server IP that will run Docker | `192.168.1.10` | Everything |
| TV box IP and model (Android 11 or newer; 4 GB RAM recommended) | `192.168.1.60`, Google TV Streamer | App install |
| Room name(s) for each box | `living`, `bedroom` | Profiles; picked on the TV at first start |
| Plex URL + token | `http://192.168.1.20:32400` | Continue, Just arrived, screensaver |
| HDHomeRun IP | `192.168.1.30` | Live TV |
| Country (UK = Freeview preset; elsewhere = XMLTV) | `UK` / `US` | Guide |
| UniFi Protect console URL + API key, go2rtc | `https://192.168.1.40` | Cameras, doorbell |
| Home Assistant URL + long-lived token | `http://192.168.1.50:8123` | Tiles, Cinema mode |
| Radarr / Sonarr URLs + API keys | | Find & request |
| Games server / gaming PC details | | Games |

Only the server and the TV box are required. Every other row switches a feature on; skip what they don't have.

Check the tools: `git`, `docker` + `docker compose` on the server, and `adb` (Android platform tools) on the person's computer. Node 20+, JDK 17+ and the Android SDK are only needed to build the app from source instead of using the release APK.

## 2. Run the hub (on the server)

```bash
git clone https://github.com/retuned-tv/retuned.git
cd retuned/hub
cp .env.example .env
```

Fill in `.env` with the person's values. Blank = feature off, and the hub starts fine with everything blank. Leave `PUBLIC_BASE_URL` blank (only set it to `http://<server-ip>:4600` if pictures or video fail to load on the TV). Set `TZ` to their timezone. After any later change to `.env`, run `docker compose up -d` again.

```bash
docker compose up -d --build
curl -s http://localhost:4600/api/health        # expect {"ok":true,...}
curl -s "http://localhost:4600/api/bootstrap?room=living" | head -c 300
```

`/api/health` shows which services the hub can see (`haConfigured`, `transcoder`, `go2rtc`, `plexMachineId`). Logs: `docker logs retuned-hub` - an unconfigured service logs "not configured" once; that is normal.

## 3. Configure rooms (hub/config/)

- `profiles.json` - one profile per room: `name`, `rows` (ids: `continue`, `recent`, `live`, `cameras`, `home`, `apps`, `radio`, `music`, `trending`, `recs-tv`, `recs-films`), `apps` (Android package names), `startupFocus`, `screensaver` (`posters` or `clock`). Optional `brandName` / `brandWord` to name the box.
- `channels.json` - the live TV channel list (see step 6).
- `cameras.json`, `ha-tiles.json`, `cinema.json`, `radio.json`, `seasonal.json` - see the feature steps.

Edits are picked up in about 10 seconds; no restart needed.

## 4. Install the app (person's computer)

On the TV: Settings → System → About → click "Android TV OS build" 7 times, then Developer options → turn on USB / network debugging.

Use the ready-made APK from the latest release (no build tools needed):

```bash
curl -LO https://github.com/retuned-tv/retuned/releases/latest/download/retuned-tv.apk
adb connect <tv-ip>:5555           # accept the prompt on the TV
adb install retuned-tv.apk
adb shell am start -n tv.retuned.app/.MainActivity
```

If `adb connect <tv-ip>:5555` is refused, the box uses Wireless debugging (most newer Google TV boxes): Developer options → Wireless debugging → Pair device with pairing code, then `adb pair <tv-ip>:<pairing-port>` with the code, then `adb connect <tv-ip>:<port>` using the "IP address & port" shown on the Wireless debugging screen (it changes when the box restarts; `adb mdns services` lists it).

The last command opens [re]tuned on the TV. To save the person typing with a remote, fill the first-start screen in for them and ask them to press OK on **Test & save**:

```bash
adb shell am start -n tv.retuned.app/.SetupActivity --es hub http://<server-ip>:4600 --es room <room>
```

Otherwise the first-start screen offers **Find my hub** (scans the local network for port 4600) or a typed address, plus the room name (must match a room in `hub/config/profiles.json`) and an optional away address for a box that reaches the hub over a VPN such as Tailscale. It can be changed later in the app's Settings → Hub address, or with `adb shell am start -n tv.retuned.app/.SetupActivity`.

Building from source instead: `cd retuned/android && ./build-apk.sh` (needs Node 20+, JDK 17+, Android SDK). `./build-apk.sh http://<server-ip>:4600 <room>` bakes the address in and skips the setup screen.

## 5. Make it HOME (ASK before running - it changes the TV)

These lines use no shell variables, so they run unchanged in PowerShell, cmd, macOS and Linux terminals. First read the current values (`adb shell settings get secure enabled_accessibility_services` and `... screensaver_components`) so they can be put back.

```bash
adb shell settings put secure enabled_accessibility_services tv.retuned.app/.HomeKeyService
adb shell settings put secure accessibility_enabled 1
adb shell pm grant tv.retuned.app android.permission.WRITE_SECURE_SETTINGS
adb shell appops set tv.retuned.app SYSTEM_ALERT_WINDOW allow
adb shell cmd notification allow_listener tv.retuned.app/.QueueWatch
adb shell pm grant tv.retuned.app android.permission.RECORD_AUDIO
adb shell pm grant tv.retuned.app android.permission.POST_NOTIFICATIONS
adb shell appops set tv.retuned.app REQUEST_INSTALL_PACKAGES allow
adb shell dpm set-active-admin tv.retuned.app/.SleepAdmin
adb shell settings put secure screensaver_components tv.retuned.app/.RetunedDream
adb shell am start -n tv.retuned.app/.MainActivity
```

The `WRITE_SECURE_SETTINGS` grant lets the app switch its HOME button service back on if a system update turns it off. If the person already uses another accessibility service, keep it: set `enabled_accessibility_services` to `<their existing value>:tv.retuned.app/.HomeKeyService`.

Verify: press HOME on the remote - [re]tuned should come to the front. With nothing in `.env` yet the home screen shows only the Apps and Radio rows and says "Nothing connected yet"; rows and menu items appear as each feature in step 6 is connected.

Undo everything: on the TV, Settings → Privacy (or Security) → Device admin apps → turn off [re]tuned (Android refuses to uninstall an active device admin, and `dpm remove-active-admin` is blocked for it), then `adb uninstall tv.retuned.app` (and clear `enabled_accessibility_services` / `screensaver_components` if the person wants the old values back - read them with `settings get secure ...` before changing them).

## 6. Features - set up only what the person has

| Feature | Settings (`hub/.env` unless noted) | Check |
|---|---|---|
| Continue / Just arrived | `PLEX_URL`, `PLEX_TOKEN`, optional `PLEX_RECENT_SECTIONS`; install + sign in to Plex on the box | `/api/plex/ondeck` returns items |
| Live TV | Run `retuned/transcoder` (`HDHR_URL=http://<hdhr>:5004 docker compose up -d --build`); hub: `HDHR_URL`, `TRANSCODER_URL=http://<server>:8888` | `/api/guide` has channels |
| Guide (UK) | `FREEVIEW_NID` = their region's Freeview network id; optional `SKY_BOUQUET` | programmes appear in `/api/guide` |
| Guide (elsewhere) | Build XMLTV with iptv-org/epg (or any XMLTV source); `XMLTV_URL=<url or path, .xml or .xml.gz>`; in `channels.json` each channel: `"source": "xmltv"`, `"xmltvId"`, `number`, `hdhrChannel` | hub log `guide xmltv ok: ...` |
| Cameras + doorbell | `UNVR_URL`, `UNVR_API_KEY`, `GO2RTC_URL`; add RTSP streams to go2rtc and set `api: origin: "*"` in its config (otherwise go2rtc refuses the app's video connection and pop-ups stay black); list cameras in `cameras.json` (`id`, `name`, `protectName`, `go2rtcSrc`, `isDoorbell`); add a `cameras` row | `ALLOW_TEST_EVENTS=true`, then `curl -X POST localhost:4600/api/test/event -d '{"type":"doorbell"}'` pops the camera on the TV |
| Microphone talk-back | A USB wireless lavalier mic set; plug its receiver into the box (USB-C hub with power pass-through if needed); `RECORD_AUDIO` granted in step 5; if the Assistant grabs the mic button: `adb shell pm disable-user --user 0 com.google.android.katniss` (undo: `pm enable`). Hold the mic button while the doorbell pop-up shows. | Talk-back needs a doorbell with two-way audio in Protect. Cheap receivers may drop off USB minutes after the mics switch off - keep the transmitter on. |
| Smart home tiles | `HA_URL`, `HA_TOKEN`; tiles in `ha-tiles.json`; a `home` row | tiles toggle |
| Cinema mode | `cinema.json`: `"enabled": true`, `lights`, `dimPct`, `pausePct`, `plexPlayerAddress` (the box's IP), optional `pauseAutomations` | start a film - lights dim |
| Games | Set up `retuned/games` (Wolf + RetroArch, NVIDIA GPU, see its README; person supplies ROMs); mount the folder with `library.json` at `/media-games`; `GAMES_SERVER_HOST`, `GAMES_LIBRARY`; install Moonlight on the box and pair once. Optional gaming PC: `GAMES_PC_HOST`, `GAMES_PC_MACS`, `APOLLO_USER`, `APOLLO_PASS` + an app tile `{ "type": "pcpower" }` | `/api/games` lists games |
| Find & request | Their own Radarr/Sonarr: `RADARR_URL`, `RADARR_KEY`, `SONARR_URL`, `SONARR_KEY`. Do not set up an arr stack for them unless asked - it's out of scope. | search works on the TV |
| Seasonal themes | `seasonal.json` rules: date window, label (`{brand}` = box name), filter by Plex section ids + genres | on the date, Just arrived changes |
| Your box, your name | `BRAND_NAME`, or `brandName` / `brandWord` per profile | name shows on the TV |

### Add-ons (off by default)

| Add-on | Switch on with |
|---|---|
| 24/7 film channel | `classics.json` tiers, `"classics": true` on a profile |
| Recommendations | `TMDB_API_KEY`, room entry in `recs.json`, `recs-tv` / `recs-films` rows; optional `ANTHROPIC_API_KEY` |
| Trending | `ENABLE_TRENDING=true` + `trending` row |
| Coming soon | `TMDB_API_KEY` (+ optional `TRAKT_CLIENT_ID`) |
| Radio | stations in `radio.json` + `radio` row |
| Apple Music | `MUSICKIT_*` (Apple Developer account), `music.json`, `music` row |
| WeatherKit | `WEATHERKIT_*` (otherwise OpenWeather: `OPENWEATHER_API_KEY`, `TOWN_*`) |
| Status strip | `KUMA_URL`, `KUMA_SLUG`, `CRITICAL_MONITORS` |
| TV input switching | `inputs.json` + `tv_input` app tile; test, then `INPUTS_ARMED=true` (it interrupts the TV - ASK first) |
| Ring doorbell | app tile `{ "id": "ring", "type": "ring", "label": "Ring Doorbell" }`; person signs in on the TV |
| Live TV / camera PiP | in the app: Settings → Live TV PiP & cameras |

## 7. Finish

- Press HOME, check each configured row fills, play something from Continue, open the guide, fire a test doorbell.
- Turn `ALLOW_TEST_EVENTS` back to `false`.
- Tell the person where their settings live (`hub/.env` and `hub/config/` on the server; the hub address and room on the TV under Settings → Hub address) and how to undo (step 5).

## If the TV can't connect

After 2 minutes without the hub the TV shows a **Can't connect** card, which closes by itself when the hub is back. On the start-up screen ("Connecting...") OK opens it straight away. Its options: Try again, Change hub address, Open Tailscale (only if installed), Wi-Fi and network, All apps, Normal home screen (HOME comes back to [re]tuned). The last two, and Tailscale, are also in the app's Settings.

1. Check the hub from another device: `curl http://<server-ip>:4600/api/health`. No answer = fix the server first (`docker ps`, `docker logs retuned-hub`).
2. Hub fine? Read the TV's log. It survives a restart and holds no addresses or tokens:

```bash
adb shell cat /sdcard/Android/data/tv.retuned.app/files/guard.log     # older lines: guard.old.log
```

| Line in guard.log | Meaning |
|---|---|
| `hub out of reach: internet ok, names ok, ...` | Only the hub is missing: server off, or its address changed (Change hub address) |
| `... internet ok, names DOWN, ...` | Name lookups are failing. With `vpn` in the networks list, the VPN has probably hung |
| `... internet DOWN, ...` | The TV's own network is down (Wi-Fi and network) |
| `asked Tailscale to connect` / `switching Tailscale off and on (try N)` | Self-repair at work: first after about a minute, then 2 minutes later, then 10, 20, 40 and 60 minutes apart |
| `hub back via ... after N min, N repairs` | Reconnected |

Self-repair only touches Tailscale if it is installed AND this TV needs it: an away address is set, or a VPN was up the last time the hub answered. If a box away from home never repairs itself, check that its away address is filled in (Settings → Hub address).

## Troubleshooting

| Symptom | Look at |
|---|---|
| TV shows "Can't connect" | See the section above |
| HOME still opens the stock launcher | `adb shell settings get secure enabled_accessibility_services` contains `tv.retuned.app/.HomeKeyService`; some boxes reset this after updates - with the `WRITE_SECURE_SETTINGS` grant from step 5 the app turns it back on by itself when opened, otherwise run step 5 again |
| Empty Continue row | `PLEX_TOKEN`, and the Plex user has something On Deck |
| Live TV won't play / "all tuners busy" | transcoder logs (`docker logs tv-transcoder`), HDHomeRun reachable, tuners free |
| No pop-up over other apps | `SYSTEM_ALERT_WINDOW` allowed (step 5) |
| Guide empty | `/api/guide` `errors` field; XMLTV channel ids match `xmltvId` exactly |

Licence: GPL-3.0. Forks must use their own name (see TRADEMARKS.md).
