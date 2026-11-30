# VoxShield — Your Voice. Your Shield.

VoxShield is a hands-free voice-activated emergency app. Save a guardian's WhatsApp number and email once, activate Guard Mode, and say **“Help” five times**. On the fifth “Help” it opens WhatsApp with a single live link, streams high-accuracy GPS and 5-second voice clips to that link, and fires an n8n webhook for zero-click guardian alerts.

No login, no panic button, no stealth black screen — the whole product lives inside a purple-pink-orange blurred mesh gradient UI.

## How it works

1. **Home (`/`)** — gradient landing page with `home.`, `about us.`, `contact.` navigation, hero copy, a Guardian Setup glass card, and an About/Contact section.
2. **Guardian setup** — `+91` WhatsApp number (stored in `localStorage` as `voxshield_phone`) and optional email (`voxshield_email`). Both are remembered on the device forever.
3. **Activate Voice Guard** — requests the microphone, starts `watchPosition` (`enableHighAccuracy: true`, `timeout: 15000`, `maximumAge: 0`), and begins a rolling `MediaRecorder` (`audio/webm;codecs=opus`, `timeslice = 5000`) that always keeps the latest 5-second pre-SOS clip in memory. The same gradient UI switches to the Active Guard card: pulsating radar, GPS pill (`GPS Locked • ±12m`), and five glowing “Help” segments.
4. **Speech-only detection** — `SpeechRecognition` / `webkitSpeechRecognition` runs continuously (`continuous`, `interimResults`, `lang: 'en-IN'`). Only the whole word `\bhelp\b` counts; volume spikes, shouting and other words are ignored. Per-`resultIndex` word counts prevent duplicate counts from interim results, and recognition auto-restarts if the browser stops it.
5. **Fifth “Help”** — the app sends the pre-SOS 5-second clip plus `{ sessionId, phone, parentEmail, lat, lng, accuracy, timestamp }` over Socket.io **and** `POST /api/sos`, builds `liveLink` and the WhatsApp message, and opens `https://wa.me/91<number>?text=...` (new tab, same-tab fallback). The SOS card keeps **Send Live Link on WhatsApp** and **Copy Live Link** buttons while GPS updates and every new 5-second clip keep streaming via `/api/session/:id/location`, `/api/session/:id/audio`, and socket events.
6. **Viewer (`/view/:sessionId`)** — same gradient theme with the VoxShield logo header. Shows a pulsing live marker, a glowing polyline of the full movement trail with per-point timestamps, “Last Updated: Xs ago”, coordinates, accuracy badge, an **Open in Google Maps** button, and a voice timeline that lists the **Pre-SOS 5-Second Clip** first followed by every live clip. Updates arrive via Socket.io with a 3-second polling fallback.

## Stack

- React 18 + Vite 5 + Tailwind CSS 3, Leaflet 1.9, socket.io-client
- Express + Socket.io on port 5000, serving the REST API, realtime rooms (`sessionId`), and the built React app from one process
- In-memory sessions: `sessions[sessionId] = { phone, parentEmail, triggeredAt, currentLocation, locationHistory, audioClips }`
- n8n in Docker for webhook-driven guardian automation

## Project structure

```
.
├── Dockerfile
├── docker-compose.yml
├── package.json              # install-all / build / start
├── README.md
├── server/
│   ├── package.json
│   └── index.js              # REST + Socket.io + n8n webhook + static client
└── client/
    ├── package.json
    ├── index.html            # Google Fonts: Space Grotesk, Manrope, Great Vibes
    ├── vite.config.js
    ├── tailwind.config.js
    ├── postcss.config.js
    └── src/
        ├── main.jsx
        ├── App.jsx           # routes / and /view/:sessionId
        ├── index.css         # mesh gradient, glass, radar, HELP segments, Leaflet
        ├── components/
        │   ├── Logo.jsx
        │   └── GradientBackdrop.jsx
        ├── utils/socket.js
        └── pages/
            ├── HomeGuard.jsx     # gradient landing + guard card + speech trigger
            └── ViewEvidence.jsx  # live map, trail, voice evidence timeline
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

Open `http://localhost:5173` on the guarded phone and the `/view/<sessionId>` link on the guardian's device. Both work on `localhost` because it counts as a secure context.

## Run with Docker (VoxShield + n8n)

```bash
docker compose up --build
```

This starts two services:

| Service | Port | Notes |
| --- | --- | --- |
| `voxshield` | `5000` | App image built from `Dockerfile`; `N8N_WEBHOOK_URL=http://n8n:5678/webhook/voxshield-sos`, `PUBLIC_URL=http://localhost:5000` |
| `n8n` | `5678` | `n8nio/n8n:latest`, persisted in the `n8n_data` volume, timezone `Asia/Kolkata` |

Open n8n at `http://localhost:5678`, create a workflow with a **Webhook** node:

- HTTP method: `POST`
- Path: `voxshield-sos`
- Activate the workflow, then connect it to whichever node should deliver the alert (WhatsApp, SMS, email, etc.).

On the fifth “Help” the backend fires a non-blocking POST to `N8N_WEBHOOK_URL` with:

```json
{
  "phone": "919876543210",
  "parentEmail": "guardian@example.com",
  "lat": 25.4358,
  "lng": 81.8463,
  "mapsUrl": "https://www.google.com/maps?q=25.4358,81.8463",
  "liveLink": "http://localhost:5000/view/<sessionId>",
  "audioUrl": "http://localhost:5000/api/audio/<sessionId>/latest",
  "timestamp": "2026-11-30T08:30:00.000Z"
}
```

Webhook failures are logged (including `parentEmail`) and never crash the server. Set `PUBLIC_URL` to your public HTTPS origin in production so links inside WhatsApp/n8n messages open on the guardian's phone.

## API

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/api/sos` | Create/update a session; body `{ sessionId, phone, parentEmail, lat, lng, accuracy, audioBase64, timestamp }`; fires the n8n webhook |
| `POST` | `/api/session/:sessionId/location` | Append `{ lat, lng, accuracy, timestamp }` to `locationHistory`, update `currentLocation`, broadcast |
| `POST` | `/api/session/:sessionId/audio` | Append a 5-second clip `{ audioBase64, timestamp, audioId? }`, broadcast |
| `GET` | `/api/session/:sessionId` | Full session snapshot (`currentLocation`, `locationHistory`, `audioClips`, `triggeredAt`) |
| `GET` | `/api/audio/:sessionId/latest` | Latest clip as playable audio with its recorded `Content-Type` |
| `GET` | `/api/health` | `{ ok, status, uptime, sessions }` |

### Session shape

```js
sessions[sessionId] = {
  phone: '919876543210',
  parentEmail: 'guardian@example.com',
  triggeredAt: '2026-11-30T08:30:00.000Z',
  currentLocation: { lat, lng, accuracy, timestamp },
  locationHistory: [{ lat, lng, accuracy, timestamp }],
  audioClips: [
    { id, base64, mimeType, durationSec: 5, timestamp, label: 'Pre-SOS 5s Clip' }
  ]
}
```

### Socket.io events

| Event | Direction | Payload |
| --- | --- | --- |
| `sos-triggered` | client → server | `{ sessionId, phone, parentEmail, lat, lng, accuracy, audioBase64, audioId, timestamp }` |
| `location-update` | client → server | `{ sessionId, lat, lng, accuracy, timestamp }` |
| `audio-chunk` | client → server | `{ sessionId, audioBase64, audioId, timestamp }` |
| `watch-session` | viewer → server | `{ sessionId }` — joins room `sessionId` and receives a snapshot |
| `unwatch-session` | viewer → server | `{ sessionId }` |
| `session-state` | server → viewer | Full snapshot on watch |
| `session-updated` | server → room | Full snapshot after every SOS/location/audio update |

Audio and location are sent over both socket and REST; the server de-duplicates clips by `audioId` and identical consecutive GPS points so the viewer shows each event once. Socket.io uses `maxHttpBufferSize: 1e7`, `pingTimeout: 60000`, `pingInterval: 25000`.

## Trigger rules

- Only the spoken word **“Help”** is counted, via `SpeechRecognition` (`en-IN`, continuous + interim).
- `helpCount` increments `1 → 5`; the same interim/final result cannot be counted twice (per-`resultIndex` processed-word tracking).
- Microphone level, shouting, and any other words are ignored.
- The fifth “Help” fires exactly once: WhatsApp opens, `POST /api/sos` + socket emit dispatch the session, and live location/audio streaming continues until **Stop Guard**.

## Requirements and notes

- Microphone, geolocation, and speech recognition need a secure context (`https://` or `localhost`) and explicit browser permission. Chrome / Edge / Android Chrome are recommended.
- Speech recognition relies on the browser's online service; without a network connection “Help” detection cannot run (the UI surfaces this).
- WhatsApp must be installed (or WhatsApp Web available) on the guarded device; the app opens `https://wa.me/91<number>` with the live link prefilled.
- Sessions are stored in memory and are lost when the server restarts. Nothing is recorded before **Activate Voice Guard** is tapped; data is only shared through the generated live link.
- Use only for genuine personal-safety purposes and with your guardian's consent.
