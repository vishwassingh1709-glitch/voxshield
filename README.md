# VoxShield

Voice-first personal safety and live emergency evidence — a zero-login, real-sensor prototype built with React, Vite, Tailwind CSS, Leaflet, Express, and Socket.io.

VoxShield turns a browser into a silent emergency beacon. The victim arms Guard Mode on `/guard`, locks the phone into a black stealth clock, and speaks naturally. A secret Hinglish phrase, a panic word, or a sustained scream starts an SOS that streams **real GPS fixes, Hinglish transcripts, and 3-second Base64 audio clips** to a guardian watching `/dashboard`. No fake routes, no placeholder pins, no database.

> **Prototype notice:** VoxShield is a demonstration project. It is not a replacement for emergency services and stores evidence in server memory only. Do not use it as a sole safety mechanism.

---

## Architecture

A **unified single-port server** serves everything from port `5000`:

```
Browser (Guard)  ── WebSocket ──┐
                                ├── Express + Socket.io ── In-memory session state
Browser (Guardian) ─ WebSocket ─┘            │
                                             └── client/dist (built React SPA)
```

- The frontend connects with `io()` using `window.location.origin` in production and `http://localhost:5000` in development (`client/src/utils/socket.js`).
- All state lives in a single `sessionState` object on the server: status, guard socket, secret phrase, contact, location history (capped at 500), transcripts, and audio clips.
- On disconnect the server **never wipes evidence**; an active SOS becomes `DISCONNECTED_LOCKED` so the guardian keeps the full trail.
- REST health check: `GET /api/health`.

---

## Directory structure

```
voxshield/
├── package.json                  # install-all / build / start orchestration
├── Dockerfile                    # Node 20 Alpine production build
├── docker-compose.yml            # Single-command deployment on port 5000
├── README.md
├── server/
│   ├── package.json              # express, socket.io, cors
│   └── index.js                  # HTTP + Socket.io + static SPA server
└── client/
    ├── package.json              # React 18, Vite 5, Tailwind 3, Leaflet, lucide-react
    ├── index.html
    ├── vite.config.js            # Dev proxy for /api and /socket.io
    ├── tailwind.config.js
    ├── postcss.config.js
    └── src/
        ├── main.jsx
        ├── App.jsx               # Client router for /, /guard, /dashboard
        ├── index.css             # Tailwind + Leaflet dark theme + animations
        ├── utils/
        │   └── socket.js         # Singleton Socket.io client
        └── pages/
            ├── Home.jsx          # Landing selector
            ├── Guard.jsx         # Victim sensors + stealth screen
            └── Dashboard.jsx     # Guardian command center
```

---

## Quick start

**Requirements:** Node.js 20 or newer, a Chromium-based browser (Chrome or Edge), and a secure context (`http://localhost` counts as secure).

```bash
# 1. Install both packages
npm run install-all

# 2. Build the React client
npm run build

# 3. Start the unified server
npm start
```

Open:

- `http://localhost:5000/` — landing page
- `http://localhost:5000/guard` — victim device
- `http://localhost:5000/dashboard` — guardian device

For a realistic demo, open `/guard` and `/dashboard` on **separate devices or browser tabs**. The guardian tab receives live updates through Socket.io.

### Development mode

```bash
# Terminal 1 — API + WebSockets on :5000
npm start

# Terminal 2 — Vite dev server with HMR on :5173
npm run dev --prefix client
```

Open `http://localhost:5173`. Vite proxies `/api` and `/socket.io` (WebSocket upgrade included) to `localhost:5000`.

---

## Docker

```bash
docker compose up --build
```

Then visit `http://localhost:5000`. The container runs the built client and the unified server on port `5000`, with `restart: unless-stopped` and `PORT=5000` / `NODE_ENV=production`.

The Dockerfile installs client dependencies, builds `client/dist`, installs production server dependencies, and starts `node server/index.js`.

---

## Using VoxShield

### 1. Arm the victim phone (`/guard`)

1. Allow **Location** when the browser prompts. The hardware status card shows:
   - `GPS LOCKED` in emerald with real coordinates and accuracy.
   - `ACQUIRING REAL GPS SATELLITES...` in amber while waiting, with a retry button.
2. Enter a **Guardian contact name** and a **Secret trigger phrase** (for example a sentence you might say naturally).
3. Optionally enable:
   - **Test Mode (Visible Controls)** — keeps the mic meter and manual SOS on screen instead of the stealth black screen.
   - **Indoor Demo Walk Simulator** — **off by default**. When explicitly enabled, coordinates drift `+0.00015` every 3 seconds from the current real fix (a fallback coordinate is used only when hardware GPS is blocked, such as on a desktop). Turn it off to send 100% genuine `navigator.geolocation` coordinates.
4. Press **ACTIVATE GUARD MODE**. The browser then requests microphone access and starts:
   - Continuous `hi-IN` speech recognition (interim + final results).
   - Web Audio scream detection (`AnalyserNode`, RMS > `0.38` sustained > `400 ms`).
   - `MediaRecorder` audio segments and a screen wake lock.
5. Unless Test Mode is on, the UI becomes a pure-black stealth clock with:
   - A dim HH:MM clock and date.
   - A tiny corner dot: dim gray while armed, faint dark red during SOS.
   - A bottom bar: **double-tap** to unlock the visible guard UI.
   - No flashes, sounds, or vibration.

### 2. Triggers

The client checks every interim and final speech result against:

- Your normalized secret phrase.
- Panic words: `bachao`, `help`, `chhodo`, `gaadi roko`, `galat rasta`, `save me`, `police`, `roko`, `mat karo`.
- Sustained acoustic spikes from the microphone stream.

On a trigger it emits `sos-triggered` immediately and starts the evidence cycle: every 3 seconds the current recorder segment is stopped, converted to a Base64 data URL, combined with the accumulated transcript and latest GPS fix, and emitted as `evidence-packet`. A new recorder segment starts immediately. Speech recognition auto-restarts after `250 ms` if it is still armed.

The manual SOS button appears in Test Mode, or after unlocking the stealth screen, for evaluator demos.

### 3. Watch on the guardian dashboard (`/dashboard`)

- Header badge: emerald **SAFE — PASSIVE GUARD ACTIVE**, pulsing red **CRITICAL SOS TRIGGERED — LIVE EVIDENCE STREAMING**, or amber **DEVICE DISCONNECTED — EVIDENCE LOCKED IN SERVER VAULT**.
- Live Leaflet + OpenStreetMap view. No marker exists until a real victim fix arrives; the map shows **“Waiting for Victim Device GPS Lock...”** until then. Once a fix arrives it flies to zoom 16, renders a glowing emerald/crimson marker with coordinates, accuracy and timestamp, and draws the red movement polyline.
- Live Hinglish transcript feed with timestamps and red danger pills.
- Audio evidence vault with native HTML5 players for every Base64 clip.
- Session identity: victim contact, armed secret phrase, audio clip count, realtime connection state, and **Reset Session**.

`Reset Session` emits `reset-session`, clears all in-memory evidence, and returns every open dashboard to the waiting state.

---

## Socket.io protocol

| Direction | Event | Payload / behavior |
| --- | --- | --- |
| client → server | `guard-armed` | `{ secretPhrase, contactName, location }` — marks the guard connection, stores identity, accepts a valid location |
| client → server | `location-ping` | `{ lat, lng, accuracy, speed, timestamp }` — valid numeric coordinates; capped 500-point history |
| client → server | `sos-triggered` | `{ reason, timestamp, location }` — status becomes `SOS_ACTIVE` |
| client → server | `evidence-packet` | `{ transcript, audioBase64, location, timestamp }` — transcript keyword scan and Base64 audio append |
| client → server | `request-sync` | Sends the current state only to the requesting socket |
| client → server | `reset-session` | Resets the full in-memory session |
| server → client | `sync-state` | Full `sessionState` snapshot (on connect, after arm/SOS/reset/disconnect) |
| server → client | `location-updated` | `{ currentLocation, locationHistory }` |
| server → client | `sos-alert` | Full `sessionState` on SOS |
| server → client | `new-evidence` | Full `sessionState` after each evidence packet |

Server Socket.io options: CORS `*`, `maxHttpBufferSize: 1e7` (10 MB), `pingTimeout: 60000`, `pingInterval: 25000`. Express JSON limit is `25mb`.

### Danger keyword scan

Transcripts are scanned against:

```
bachao, help, chhodo, gaadi roko, roko, galat rasta, galat, police,
save me, mat karo, door hato, dar lag raha
```

plus the full secret phrase and each secret-phrase word of 3+ characters. Matches are returned in `matchedKeywords`, and `isDanger` is true when the list is non-empty.

---

## REST API

| Method | Path | Response |
| --- | --- | --- |
| `GET` | `/api/health` | `{ ok: true, status, uptime }` |

Everything else is served from `client/dist`, with an SPA fallback so `/`, `/guard`, and `/dashboard` all boot the React app.

---

## Privacy and persistence

- Nothing is written to disk or to a database.
- GPS, transcripts, and audio clips live only in the Node process memory.
- Audio is stored as Base64 data URLs exactly as received from `MediaRecorder`; no third-party upload occurs.
- On guard socket disconnect, evidence is preserved; an active SOS becomes `DISCONNECTED_LOCKED`.
- Resetting the session or restarting the server destroys all evidence.

---

## Browser notes and troubleshooting

| Symptom | Cause / fix |
| --- | --- |
| GPS stays on “ACQUIRING” | Permission blocked, desktop without a location provider, or no fix yet. Allow location for the site and press **Retry GPS permission**. For indoor demos only, enable the simulator. |
| Speech recognition unsupported | Use Chrome or Edge. Firefox/Safari do not expose the same Web Speech API. |
| Speech triggers do not fire | Allow the microphone, stay on `localhost` or HTTPS, and keep the tab visible. Chrome’s speech service also needs network access. |
| No audio clips on the dashboard | The microphone was denied, or `MediaRecorder` is unsupported. Transcript/GPS-only packets still flow. Grant mic permission and re-arm. |
| Map tiles are blank | OpenStreetMap tiles need network access. Coordinates, marker, and polyline still work once fixes arrive. |
| No wake lock | Not all browsers support `navigator.wakeLock`; the UI reports `unsupported` and continues. |
| Port 5000 already in use | Stop the other process or start with `PORT=5001 npm start` (and build/connect accordingly). |
| Dashboard shows amber `DISCONNECTED_LOCKED` | The guard tab closed or lost its socket mid-SOS. Evidence is intentionally preserved; press **Reset Session** to clear it. |

Sensors require HTTPS in any non-localhost deployment. The Vite dev server on `http://localhost:5173` is a secure context, but the socket client connects directly to `http://localhost:5000` as specified.

---

## 60-second verification

```bash
npm run install-all
npm run build
npm start
```

1. Open `http://localhost:5000/dashboard` and confirm the waiting overlay and `SAFE — PASSIVE GUARD ACTIVE`.
2. Open `http://localhost:5000/guard` in a second tab, allow Location and Microphone, enter a contact and secret phrase.
3. Enable **Test Mode** and **Indoor Demo Walk Simulator** for a desk demo, then press **ACTIVATE GUARD MODE**.
4. Wait for the GPS pill to show drifting coordinates, then press **Trigger SOS manually** (or say the secret phrase).
5. Back on the dashboard: the header turns red, the map follows the trail, and transcript/audio cards populate every 3 seconds.
6. Close the guard tab mid-SOS → the dashboard turns amber and keeps all evidence.
7. Press **Reset Session** → the dashboard returns to SAFE with zero evidence.

---

## Scripts

| Location | Command | Purpose |
| --- | --- | --- |
| root | `npm run install-all` | Install server and client dependencies |
| root | `npm run build` | Build the React client into `client/dist` |
| root | `npm start` | Start the unified server on port 5000 |
| client | `npm run dev` | Vite dev server on port 5173 |
| client | `npm run build` | Production build |
| server | `npm start` | Start the server directly |

**Environment variables:** `PORT` (default `5000`) and `NODE_ENV` (`production` in Docker). The server binds to `0.0.0.0`.