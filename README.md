# CineLink

Phone-controlled video playback on Android TV. You paste a direct video link on your phone, the TV streams it straight from the source, and playback keeps going after you close the phone app.

Remote commands travel as small JSON messages over a WebSocket; video bytes never pass through the CineLink backend.

## What v1 does

- Email/password accounts (Supabase Auth).
- Pair Android TV devices by scanning a QR code or typing a 6-character code.
- Send direct MP4, HLS (`.m3u8`) and DASH (`.mpd`) URLs from the phone to a paired TV.
- TV-side remote: play/pause/resume, stop, ±10 s seek, speed (0.75x–2x), volume.
- History of everything played, with resume position, playable on any online TV.
- Live device presence and playback state on the phone.

Not in v1: DRM-protected streams (Netflix, Prime, etc.), web pages that hide their stream (YouTube, most streaming sites), embedded browser detection, subtitles/audio track selection, queues, remote wake from standby, iOS builds, push notifications.

## How it works

```
Phone app (Expo)                         Backend (Fastify)                Supabase
 ├─ Supabase Auth (email/password)  ───► verifies JWT via auth.getUser ─► Postgres (devices,
 ├─ REST: pair / devices / history  ───► REST + WebSocket hub              pairing_sessions, history)
 └─ WebSocket (role: phone)         ───► routes commands by deviceId
                                             ▲
TV app (Expo + react-native-tvos)            │ WebSocket (role: tv, device token)
 ├─ pairs with code, stores device token ────┘
 └─ expo-video streams the URL directly from the source
```

- **Pairing:** the TV generates a random device token locally and sends only its SHA-256 hash with a 6-character code (5-minute TTL). The phone claims the code via `POST /api/pair/claim` (atomic `claim_pairing` Postgres function). The TV polls `GET /api/pair/status/:pairingId` with its token until claimed; the token never travels back through the API. The TV stores it with `expo-secure-store`.
- **Realtime:** both sides connect to `/ws` and send `{ "type": "auth", ... }` first. The server keeps one connection per device (a newer TV connection replaces the old one), forwards commands to the TV, and returns `command_result` to the phone. The TV publishes its playback state; the backend persists it to `devices.playback_state` and upserts `history` keyed by `(user_id, sha256(url))`.
- **Shared protocol:** `packages/protocol` holds the Zod schemas and TypeScript types used by both the app and the backend.

## Repository layout

```
apps/app          Expo app for Android phones and Android TV (src/mobile, src/tv, src/core)
apps/backend      Fastify REST API + WebSocket hub, Dockerfile, tests
packages/protocol Shared Zod schemas/types for REST payloads and WebSocket messages
supabase/         SQL migration (tables, RLS, claim_pairing RPC)
render.yaml       Render Blueprint for the backend
```

## Prerequisites

- Node.js 24+ and npm 11+.
- A Supabase project (this repo is already wired to the `TV APP` project `ipmohcstypaljufnpkyg`; `.env` and `eas.json` contain its URL and publishable key).
- An Expo account for EAS builds.
- Optional: Docker, for building the backend image locally.

## 1. Supabase

The migration in `supabase/migrations/0001_init.sql` creates `devices`, `pairing_sessions`, `history`, row-level security policies, grants, and the `claim_pairing` function. It is already applied to the `TV APP` project. For a fresh project, run the SQL in the Supabase SQL editor or with the Supabase CLI.

- Keep **Confirm email** as you prefer it. With confirmation enabled, new users must click the email link before signing in (the app tells them so).
- The backend needs the project's **service role key** (Project Settings → API keys). It is used only to verify user access tokens and read/write tables on behalf of the backend; it must never be placed in the app build.

## 2. Backend

### Local development

```powershell
cd "D:\movie tv app"
Copy-Item apps/backend/.env.example apps/backend/.env   # fill in SUPABASE_SERVICE_ROLE_KEY
npm install
npm run dev:backend                                   # http://localhost:8787
```

`npm test` runs the backend test suite (Vitest, in-memory store), `npm run typecheck` checks every workspace.

Environment variables:

| Variable | Required | Notes |
| --- | --- | --- |
| `SUPABASE_URL` | yes | `https://ipmohcstypaljufnpkyg.supabase.co` |
| `SUPABASE_SERVICE_ROLE_KEY` | yes | Secret; server only |
| `PORT` | no | Default `8787` (Render injects its own) |
| `HOST` | no | Default `0.0.0.0` |

### Deploy to Render (free plan)

`render.yaml` defines a Docker web service named `cinelink-backend` in the Frankfurt region (closest to the Supabase project in `eu-west-1`) with a `/health` check.

1. Push this repository to GitHub (or GitLab).
2. In Render: **New → Blueprint**, pick the repository. Render reads `render.yaml` and prompts for `SUPABASE_SERVICE_ROLE_KEY` — paste the Supabase service role key.
3. After the deploy finishes, copy the service URL (`https://<name>.onrender.com`) and set it as `EXPO_PUBLIC_BACKEND_URL`:
   - `apps/app/.env` for local runs;
   - `apps/app/eas.json` → `build.base.env` for EAS cloud builds (the `.env` file is not uploaded to EAS because it is gitignored).
4. Verify with `GET https://<name>.onrender.com/health` → `{"ok":true}`.

To test the Docker image locally:

```powershell
docker build -f apps/backend/Dockerfile -t cinelink-backend .
docker run --rm -p 8787:8787 -e SUPABASE_URL=https://ipmohcstypaljufnpkyg.supabase.co -e SUPABASE_SERVICE_ROLE_KEY=<key> cinelink-backend
```

Render's free instance spins down after ~15 minutes without traffic, which drops WebSocket connections and causes a short cold start on the next request. The apps reconnect automatically, and opening the app before watching wakes the backend. For always-on presence, upgrade the instance or host the container anywhere that stays up.

## 3. Build the apps

The same Expo project produces two APKs:

- `preview` — phone app (Android phone/tablet).
- `preview_tv` — Android TV app (sets `EXPO_TV=1`, which enables `@react-native-tvos/config-tv`; adds leanback launcher support, TV banner/icon, no touchscreen requirement).

The TV app cannot run in Expo Go; it must be installed from the built APK.

```powershell
cd "D:\movie tv app\apps\app"
eas login                 # or set $env:EXPO_TOKEN
eas init                  # first time only: links the project to your Expo account
eas build --platform android --profile preview      # phone APK
eas build --platform android --profile preview_tv   # Android TV APK
```

Both profiles build an internal-distribution APK signed with the debug keystore (`withoutCredentials: true`), which is fine for sideloading. If you later publish to Google Play, remove that flag and let EAS manage a release keystore.

### Installing

- **Phone:** open the build page link from EAS on the phone and install the APK (allow installing from unknown sources).
- **Android TV:** enable Developer options → USB debugging / unknown sources, then either
  - `adb install -r cinelink-tv.apk` over your network (`adb connect <tv-ip>:5555`), or
  - sideload with a TV file manager / Downloader app using the EAS artifact URL.
- The APK is signed with a debug key; if you later switch signing keys you will need to uninstall the old app first.

### Using it

1. Open CineLink on the TV. It shows a pairing code and QR code (the code refreshes automatically when it expires).
2. On the phone, create an account / sign in, tap **Pair a TV**, then scan the QR code or type the code.
3. Paste a direct video URL (and an optional title) and tap **Play on TV**.
4. Use the remote controls. Closing the phone app does not stop playback.

### Local app development

```powershell
cd "D:\movie tv app"
npm run dev:app           # Expo dev server; use a development build on the phone
```

`EXPO_PUBLIC_BACKEND_URL` must be reachable from the device (use your computer's LAN IP, e.g. `http://192.168.1.20:8787`, rather than `localhost`). `http://` video URLs and backends work on Android because the build enables cleartext traffic. Missing `EXPO_PUBLIC_*` values show a setup screen listing what is missing instead of crashing.

## Backend API summary

| Route | Auth | Purpose |
| --- | --- | --- |
| `GET /health` | none | Liveness check |
| `POST /api/pair/start` | none (rate limited per IP) | TV creates a pairing session: `{ deviceName, deviceToken }` → `{ pairingId, code, expiresAt }` |
| `GET /api/pair/status/:pairingId` | TV device token | Poll pairing state: `pending` / `claimed` / `expired` |
| `POST /api/pair/claim` | Supabase user JWT | Phone claims a code: `{ code }` → `{ device }` |
| `GET /api/devices` | Supabase user JWT | List paired TVs with live `online` flag and last playback state |
| `DELETE /api/devices/:id` | Supabase user JWT | Unpair; disconnects the TV and it returns to the pairing screen |
| `GET /api/history` | Supabase user JWT | Recent history (`?limit=`, default 50, max 100) |
| `DELETE /api/history/:id` | Supabase user JWT | Remove a history entry |
| `GET /ws` | first message `auth` | WebSocket hub |

WebSocket messages (all validated by Zod in `packages/protocol`):

- Client → server: `auth` (`role: phone` with Supabase JWT, or `role: tv` with device token), phone `command` (`{ deviceId, requestId, command }`), TV `state` and `command_result`.
- Server → client: `auth_ok`, `auth_error`, `command`, `command_result`, `device_state`, `presence`, `error`.
- Commands: `play` (`item`, optional `startPositionMs`), `pause`, `resume`, `stop`, `seek`, `setSpeed`, `setVolume`.

## Security notes

- `SUPABASE_SERVICE_ROLE_KEY` is only used by the backend. The app ships only the Supabase URL and publishable key, which are safe to embed.
- Device tokens are 32 random bytes generated on the TV; only their SHA-256 hash is stored in `pairing_sessions` and `devices`. A leaked database read does not expose usable TV tokens.
- Row-level security is enabled on all tables. `authenticated` users can only `SELECT`/`DELETE` their own rows; all writes go through the backend's service role. `pairing_sessions` has no client grants at all.
- Pairing codes are 6 characters from a 32-symbol alphabet (no ambiguous `0/O/1/I`), expire after 5 minutes, are single-use, and claiming is rate limited per user (10/min); pair-start is limited per IP (30/min).
- The backend never proxies or stores video bytes; it only stores URLs, titles and playback positions.

## Known limitations

- Presence (`online`) is tracked in memory, so the backend must run as a single instance.
- Android TV may suspend background apps and cannot always be woken remotely; the TV app reconnects when it is in the foreground.
- Playback only works when the TV itself can reach the video URL (no authenticated/proxied streams, no DRM).
- The TV app keeps only the current item in memory; after a TV app restart, resume a past item from History.
- Command acknowledgement means the TV accepted the command; the real result arrives via the next playback state update.
