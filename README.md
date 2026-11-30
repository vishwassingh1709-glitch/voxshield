# VoxShield — One-Tap Voice Emergency

VoxShield is a single-purpose personal safety app: type your emergency WhatsApp number once, tap **ACTIVATE GUARD**, and the screen turns pitch black while the browser listens. After **5 shouts or screams**, it sends your saved contact **one live link** over WhatsApp that shows your real GPS location and the voice clips recorded around the alert — updating live.

No accounts, no guardian dashboard, no secret phrases. One number, one button, one link.

## How it works

1. **Home (`/`)** — one `+91` WhatsApp number input (saved forever in `localStorage` as `voxshield_phone`) and one **ACTIVATE GUARD** button.
2. **Arm** — requests the microphone (`getUserMedia({ audio: true })`), real GPS (`watchPosition`, high accuracy) and a screen wake lock, then shows a pure-black stealth screen with a dim clock and a tiny Exit control.
3. **Detect** — an `AnalyserNode` computes live RMS from the mic. Every spike above `RMS > 0.16` counts as a shout (600 ms cooldown). Continuously spoken `"bachao"` / `"help"` (hi-IN `SpeechRecognition`) also count. Audio is recorded continuously in 5-second `MediaRecorder` chunks (`audio/webm` → Base64).
4. **Trigger at 5** — the app emits `sos-triggered` and POSTs `/api/sos` with `{ sessionId, phone, lat, lng, audioBase64, timestamp }`, builds `window.location.origin + "/view/" + sessionId`, and opens WhatsApp for `wa.me/91<number>` with that link. GPS pings and new 5-second clips keep streaming to the session in the background.
5. **Viewer (`/view/:sessionId`)** — the contact opens the link and instantly sees a red alert banner with the exact trigger time, a live Leaflet map with an **Open in Google Maps** button, and audio players for the captured voice clips as they arrive.

## Stack

- React 18 + Vite 5 + Tailwind CSS 3, Leaflet 1.9, socket.io-client
- Express + Socket.io on port 5000, serving the REST API, realtime session rooms, and the built React app from one process
- In-memory sessions (no database): `sessions[sessionId] = { phone, lat, lng, locationHistory, audioClips, triggeredAt }`

## Project structure

```
.
├── Dockerfile
├── docker-compose.yml
├── package.json              # install-all / build / start
├── README.md
├── server/
│   ├── package.json
│   └── index.js              # REST + Socket.io + static client + SPA fallback
└── client/
    ├── package.json
    ├── index.html
    ├── vite.config.js
    ├── tailwind.config.js
    ├── postcss.config.js
    └── src/
        ├── main.jsx
        ├── App.jsx           # routes / and /view/:sessionId
        ├── index.css
        ├── utils/socket.js
        └── pages/
            ├── HomeGuard.jsx     # one-tap activation + stealth shout detector
            └── ViewEvidence.jsx  # live map + voice evidence viewer
```

## Run locally

```bash
npm run install-all   # install server + client dependencies
npm run build         # build client/dist
npm start             # http://localhost:5000
```

Development with hot reload:

```bash
node server/index.js            # terminal 1 — API + sockets on :5000
npm run dev --prefix client     # terminal 2 — Vite on :5173 (proxies /api and /socket.io)
```

Open `http://localhost:5173` on the victim device and the `/view/<sessionId>` link on the contact device. Both work on `localhost` because it counts as a secure context.

## Run with Docker

```bash
docker compose up --build
```

The image builds the client in a Node 20 Alpine stage, installs production server dependencies, serves `client/dist` on port 5000, and maps `5000:5000`.

## API

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/api/sos` | Create/update a session; body `{ sessionId, phone, lat, lng, audioBase64, timestamp }` |
| `GET` | `/api/session/:sessionId` | Latest snapshot: phone, lat/lng, `locationHistory`, `audioClips`, `triggeredAt` |
| `GET` | `/api/health` | `{ ok, status, uptime, sessions }` |

### Socket.io events

| Event | Direction | Payload |
| --- | --- | --- |
| `sos-triggered` | client → server | `{ sessionId, phone, lat, lng, audioBase64, timestamp }` |
| `location-ping` | client → server | `{ sessionId, lat, lng, timestamp }` |
| `audio-clip` | client → server | `{ sessionId, audioBase64, timestamp }` |
| `watch-session` | viewer → server | `{ sessionId }` — joins the session room and gets a snapshot |
| `unwatch-session` | viewer → server | `{ sessionId }` |
| `session-state` | server → viewer | Full session snapshot on watch |
| `session-updated` | server → room | Full snapshot after every SOS/location/audio update |

Socket.io is configured with `maxHttpBufferSize: 1e7`, `pingTimeout: 60000`, and `pingInterval: 25000`.

## Trigger rules

- Shout: mic RMS above **0.16** (`AnalyserNode`, `fftSize 512`), one count per **600 ms**.
- Spoken: `"bachao"` or `"help"` in the continuous `hi-IN` transcription (1.5 s de-duplication).
- The 5th count fires exactly once: socket emit + `POST /api/sos` fallback, then the WhatsApp deep link.

## Requirements and notes

- Microphone, geolocation, speech recognition and wake lock need a secure context (`https://` or `localhost`) and explicit browser permission. Chrome / Edge / Android Chrome are recommended.
- WhatsApp must be installed (or WhatsApp Web available) on the victim device; the app opens `https://wa.me/91<number>` with the live link prefilled.
- Sessions are stored in memory and are lost when the server restarts. Nothing is recorded before ACTIVATE GUARD is tapped; data is only shared through the generated live link.
- Use only for genuine personal-safety purposes and with your contact's consent.
