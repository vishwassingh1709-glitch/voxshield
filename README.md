# VoxShield

**Zero-touch voice emergency & live evidence streaming — prototype.**

VoxShield is a demo-ready personal safety system. A guard device listens for a secret phrase, a panic
pitch, or a manual trigger; the moment an SOS fires, the dashboard receives a live GPS trail, running
transcripts, and playable audio clips. The backend simulates the SMS/WhatsApp dispatch to your
emergency contact with a live tracking link.

Everything runs from **one container on one port**. No database, no API keys, no external services.

---

## Why a unified single-port architecture?

Most demo stacks split the React app and API across two ports, then fight CORS, proxy rewrite rules,
and WebSocket upgrade failures. VoxShield removes that entire class of problems:

- Express serves the built React SPA (`client/dist`) **and** the REST API.
- Socket.io attaches to the **same HTTP server** on the **same origin**.
- The browser calls `/api/...` and `ws://<host>:5000/socket.io` relatively — no URL configuration.
- Docker only publishes **5000:5000**.

One origin, one port, zero CORS.

---

## Architecture

```
                 Browser — single origin http://localhost:5000
 ┌────────────────────────────────────────────────────────────────────────────┐
 │  Guard view                         Dashboard view                          │
 │  mic · GPS · panic simulation        transcripts · GPS trail · audio · SMS   │
 └───────────────┬─────────────────────────────────┬──────────────────────────┘
                 │ REST /api/*                     │ Socket.io (same origin)
                 └───────────────┬─────────────────┘
                                 ▼
 ┌────────────────────────────────────────────────────────────────────────────┐
 │  Node.js 20 · Express · Socket.io — port 5000                              │
 │                                                                            │
 │  REST API        /api/health  /api/session  /api/sos  /api/evidence ...    │
 │  Realtime        start-guard · sos-triggered · evidence-stream · ...       │
 │  Static          client/dist + SPA fallback (index.html)                   │
 │  State           in-memory session store (no database)                     │
 └────────────────────────────────────────────────────────────────────────────┘
```

### SOS data flow

```
Guard client                  VoxShield server                    Dashboard clients
     │                               │                                    │
     │── start-guard ───────────────▶│ reset to SAFE, store config         │
     │                               │── dashboard-update ────────────────▶│
     │── evidence-stream ───────────▶│ append transcript/GPS/audio         │
     │                               │── dashboard-update ────────────────▶│ render live evidence
     │── sos-triggered ─────────────▶│ status=SOS, simulated SMS log       │
     │                               │── dashboard-update ────────────────▶│ SOS banner + track link
     │         (tab closed / mic lost)│                                    │
     │── disconnect ────────────────▶│ deviceConnected=false               │
     │                               │── device-disconnected ─────────────▶│ evidence stays playable
```

Evidence is never deleted on disconnect. Only a new `start-guard` or `reset-demo` clears the store.

---

## Quick start (Docker)

```bash
docker compose up --build
```

Open **http://localhost:5000**.

That is the whole setup. The image is multi-stage: it builds the React client, installs only
production server dependencies, copies the static bundle, and runs as the non-root `node` user with a
container health check.

To run detached:

```bash
docker compose up --build -d
docker compose logs -f voxshield
```

Stop it:

```bash
docker compose down
```

> The `client/` React app is required for the UI. Until it is built, the server still boots and serves
> a built-in "API online" placeholder page plus the full REST/Socket API.

---

## Local development (without Docker)

```bash
# 1. Build the client once (Vite/CRA output must land in client/dist)
cd client
npm install
npm run build

# 2. Install and start the unified server
cd ../server
npm install
npm start
```

Open **http://localhost:5000**. The server serves `client/dist`, so rebuild the client after UI
changes. For fast UI iteration, run the client dev server on its own port and proxy `/api` and
`/socket.io` to `http://localhost:5000`; Docker and the production path remain single-origin.

---

## Environment variables

**None are required.** The container starts with sensible defaults and no secrets.

| Variable      | Default      | Purpose                                                                 |
| ------------- | ------------ | ----------------------------------------------------------------------- |
| `PORT`        | `5000`       | HTTP + WebSocket port.                                                  |
| `HOST`        | `0.0.0.0`    | Bind address.                                                           |
| `PUBLIC_URL`  | *(derived)*  | Public base URL used inside simulated SMS tracking links, e.g. `https://voxshield.example.com`. Falls back to the request/socket host, then `http://localhost:5000`. |
| `CORS_ORIGIN` | `*`          | Allowed origin for the REST/Socket.io CORS layer. Same-origin traffic needs no change; tighten this if you expose the demo publicly. |
| `NODE_ENV`    | `production` | Set by the Dockerfile.                                                  |

There is no database URL, no Twilio key, no speech API key, no map key. The session lives in memory
and resets when the process restarts.

---

## Project structure

```
voxshield/
├── Dockerfile              # Multi-stage: build client → install server → runtime
├── docker-compose.yml      # Single voxshield service, 5000:5000, restart unless-stopped
├── README.md
├── server/
│   ├── package.json        # express, socket.io, cors; "npm start"
│   └── index.js            # REST API + Socket.io + in-memory store + static SPA
└── client/                 # React client (built to client/dist)
    └── dist/               # Served by Express
```

---

## Realtime protocol (Socket.io)

Connect to the **same origin**:

```js
import { io } from 'socket.io-client';

const guard = io({ auth: { role: 'guard' } }); // guard device
const dash = io();                             // dashboard (default role)
```

A socket is also treated as a guard after it emits any guard event, so `role` is a convenience, not a
hard requirement.

### Client → server

| Event            | Payload                                                                 | Ack                                      |
| ---------------- | ----------------------------------------------------------------------- | ---------------------------------------- |
| `start-guard`    | `{ userName, emergencyContact, secretPhrase }`                          | `{ ok, session }`                        |
| `sos-triggered`  | `{ reason: 'SECRET_PHRASE' \| 'PANIC_PITCH' \| 'MANUAL_SIMULATION' }`   | `{ ok, session }`                        |
| `evidence-stream`| `{ text, audioBase64, lat, lng, timestamp, accuracy? }`                 | `{ ok, accepted, autoSosTriggered, counts }` |
| `reset-demo`     | *none*                                                                  | `{ ok, session }`                        |
| `request-update` | *none*                                                                  | `{ ok, session }` (also re-emits full state) |

Notes:

- `audioBase64` accepts raw base64 or a full `data:audio/webm;base64,...` URL. Clips up to **10 MB**
  are stored; the socket transport allows payloads up to 50 MB.
- `timestamp` accepts ISO strings, epoch milliseconds, or epoch seconds. Invalid values fall back to
  server time.
- If incoming `text` contains the configured `secretPhrase` (case-insensitive), the server
  automatically raises SOS with reason `SECRET_PHRASE`, even if no explicit trigger was sent.
- `PANIC_PITCH` detection is performed on the guard device (audio analysis) and reported through
  `sos-triggered`; the server records it as the trigger reason.

### Server → clients

| Event                 | When                                                        |
| --------------------- | ----------------------------------------------------------- |
| `session-state`       | Immediately on connect (full session snapshot).             |
| `dashboard-update`    | `{ reason, session }` after every mutation and on connect.  |
| `device-disconnected` | When the last guard socket drops while `status === 'SOS'`.  |
| `session-reset`       | After `reset-demo`.                                         |

### Disconnect semantics

- If a **guard** client disconnects while the session is `SOS`, the server sets
  `deviceConnected = false` and emits `device-disconnected`.
- Transcripts, GPS points, audio clips, and SMS logs are **kept intact**; the dashboard can still play
  every clip.
- Dashboard sockets disconnecting never mark the guard device offline.

---

## REST API

All responses are JSON unless noted. Base URL: `http://localhost:5000`.

| Method | Path                     | Description                                                        |
| ------ | ------------------------ | ------------------------------------------------------------------ |
| `GET`  | `/api/health`            | Liveness, session status, counts, whether the client bundle exists.|
| `GET`  | `/api/session`           | Full in-memory session, including audio base64.                    |
| `POST` | `/api/start-guard`       | Body `{ userName, emergencyContact, secretPhrase }`; resets session.|
| `POST` | `/api/sos`               | Body `{ reason }`; raises SOS and creates a simulated SMS log.     |
| `POST` | `/api/evidence`          | Body `{ text, audioBase64, lat, lng, timestamp }`; appends evidence.|
| `POST` | `/api/reset-demo`        | Clears the session for a clean re-test.                            |
| `GET`  | `/api/track/:token`      | Sanitized public snapshot for the SMS tracking link (no secret).   |
| `GET`  | `/api/audio/:id`         | Streams a stored audio clip with its original MIME type.           |

The SPA fallback serves `client/dist/index.html` for any non-API route, including `/track/:token`, so
the React app can render the read-only live tracking page.

---

## 60-second test guide

### With the UI

1. Run `docker compose up --build` and open **http://localhost:5000**.
2. Enter a name, an emergency contact, and a secret phrase (e.g. `bluebird`), then start the guard.
3. Open the dashboard in a second tab.
4. Trigger SOS three ways:
   - say the secret phrase (`SECRET_PHRASE`),
   - use the panic-pitch / manual simulation control (`PANIC_PITCH` / `MANUAL_SIMULATION`).
5. Watch the dashboard: SOS banner, transcript lines, GPS trail, audio clips, and a simulated
   SMS/WhatsApp log with a live tracking URL.
6. Close the guard tab. The dashboard shows **device disconnected** and every piece of evidence remains
   playable.
7. Use **Reset demo** to return to a clean `SAFE` state.

### Without a UI (curl)

```bash
# 1. Health
curl -s http://localhost:5000/api/health

# 2. Start a guard session
curl -s -X POST http://localhost:5000/api/start-guard \
  -H "Content-Type: application/json" \
  -d '{"userName":"Vishwas","emergencyContact":"+15550001111","secretPhrase":"bluebird"}'

# 3. Send evidence containing the secret phrase — this auto-raises SOS
curl -s -X POST http://localhost:5000/api/evidence \
  -H "Content-Type: application/json" \
  -d '{"text":"please help bluebird","lat":28.6139,"lng":77.2090,"timestamp":1764500000000}'

# 4. Inspect the session; note trackingToken and trackingUrl in smsLogs
curl -s http://localhost:5000/api/session

# 5. Open the sanitized tracking snapshot (replace TOKEN)
curl -s http://localhost:5000/api/track/TOKEN

# 6. Reset
curl -s -X POST http://localhost:5000/api/reset-demo
```

Expected results: step 2 returns `status: "SAFE"`, step 3 flips it to `"SOS"` with
`sosReason: "SECRET_PHRASE"` and adds an `smsLogs` entry whose `status` is `SIMULATED`.

---

## Docker details

- **Multi-stage build**: `node:20-alpine` builds the client, installs production-only server deps, and
  copies only the runtime artifacts into the final image.
- **Non-root**: the app runs as the unprivileged `node` user.
- **Health check**: `wget` against `/api/health` every 30s, with a 10s start period.
- **Restart policy**: `unless-stopped` in Compose.
- **One published port**: `5000:5000`, HTTP and WebSocket together.

---

## Troubleshooting

| Symptom | Cause / fix |
| ------- | ----------- |
| `Port 5000 is already in use` | Stop the other process, or change the Compose mapping to `"5050:5000"` and open `http://localhost:5050`. |
| Page says "Backend online" but no UI | The client has not been built. Run `cd client && npm install && npm run build`, then rebuild the image. |
| Docker build fails at `COPY client/` | The `client/` directory or its `package.json` is missing. Add the React app, then rebuild. |
| WebSocket disconnects behind a proxy | Ensure the proxy forwards HTTP/1.1 upgrade headers for `/socket.io`. Managed platforms usually do this automatically; same-origin Docker access does not need it. |
| Tracking link points at `localhost` from another device | Set `PUBLIC_URL` (for example `http://192.168.1.20:5000`) before starting the container so SMS links are reachable on your LAN. |
| Evidence disappears after restart | Expected: persistence is intentionally in-memory for a zero-dependency demo. |
| Audio clip is rejected | Keep clips under 10 MB decoded; send raw base64 or a `data:audio/...;base64,` URL. |

---

## Limitations & safety

- **Prototype, not a replacement for emergency services.** The SMS/WhatsApp dispatch is simulated and
  never leaves the machine.
- **Single active session.** One guard session is shared by every connected dashboard, which keeps the
  demo simple and deterministic.
- **In-memory only.** Restarting the container clears evidence.
- **No authentication.** Anyone who can reach the port can view the dashboard. Keep it on localhost or
  a trusted network; add auth before exposing it publicly.
- **Secret-phrase matching is literal**, case-insensitive, and runs on server-received transcripts.
  Panic-pitch detection belongs to the guard client and is reported as a trigger reason.
- Configure a real SMS/voice provider and durable storage before any production use.