'use strict';

const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const path = require('path');

const cors = require('cors');
const express = require('express');
const { Server } = require('socket.io');

const PORT = Number(process.env.PORT) || 5000;
const HOST = process.env.HOST || '0.0.0.0';
const PUBLIC_URL = (process.env.PUBLIC_URL || '').trim().replace(/\/+$/, '');
const CORS_ORIGIN = process.env.CORS_ORIGIN || '*';

const CLIENT_DIST = path.resolve(__dirname, '..', 'client', 'dist');
const CLIENT_INDEX = path.join(CLIENT_DIST, 'index.html');

const MAX_TEXT_LENGTH = 4000;
const MAX_AUDIO_BYTES = 10 * 1024 * 1024;
const SOS_REASONS = new Set(['SECRET_PHRASE', 'PANIC_PITCH', 'MANUAL_SIMULATION']);
const SERVER_STARTED_AT = new Date().toISOString();

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: CORS_ORIGIN, methods: ['GET', 'POST'] },
  maxHttpBufferSize: 50 * 1024 * 1024,
  pingInterval: 25000,
  pingTimeout: 20000
});

/* -------------------------------------------------------------------------- */
/* In-memory session store                                                    */
/* -------------------------------------------------------------------------- */

function nowIso() {
  return new Date().toISOString();
}

function newId() {
  return crypto.randomUUID();
}

function createSession() {
  return {
    id: newId(),
    status: 'SAFE',
    userName: 'Guest',
    emergencyContact: '',
    secretPhrase: '',
    deviceConnected: false,
    sosReason: null,
    sosAt: null,
    trackingToken: null,
    trackingUrl: null,
    startedAt: nowIso(),
    updatedAt: nowIso(),
    locations: [],
    transcripts: [],
    audioChunks: [],
    smsLogs: []
  };
}

let session = createSession();
const guardSockets = new Set();

function broadcast(reason) {
  session.updatedAt = nowIso();
  io.emit('dashboard-update', { reason, session });
}

function clampString(value, maxLength) {
  return typeof value === 'string' ? value.trim().slice(0, maxLength) : '';
}

function toFiniteNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function normalizeTimestamp(value) {
  if (value === null || value === undefined || value === '') return nowIso();

  let date;
  if (typeof value === 'number') {
    date = new Date(value < 1e12 ? value * 1000 : value);
  } else {
    const numeric = Number(value);
    if (Number.isFinite(numeric) && String(value).trim() !== '') {
      date = new Date(numeric < 1e12 ? numeric * 1000 : numeric);
    } else {
      date = new Date(String(value));
    }
  }

  return Number.isNaN(date.getTime()) ? nowIso() : date.toISOString();
}

function baseUrlFromRequest(req) {
  if (PUBLIC_URL) return PUBLIC_URL;

  const forwardedProto = req.headers['x-forwarded-proto'];
  const forwardedHost = req.headers['x-forwarded-host'];
  const proto = String(forwardedProto || req.protocol || 'http').split(',')[0].trim();
  const host = forwardedHost || req.headers.host;

  return host ? `${proto}://${host}` : `http://localhost:${PORT}`;
}

function baseUrlFromSocket(socket) {
  if (PUBLIC_URL) return PUBLIC_URL;

  const headers = socket.handshake.headers || {};
  const proto = String(headers['x-forwarded-proto'] || 'http').split(',')[0].trim();
  const host = headers['x-forwarded-host'] || headers.host;

  return host ? `${proto}://${host}` : `http://localhost:${PORT}`;
}

/* -------------------------------------------------------------------------- */
/* Audio helpers                                                              */
/* -------------------------------------------------------------------------- */

function decodeAudioPayload(rawValue) {
  if (typeof rawValue !== 'string') return null;

  let value = rawValue.trim();
  if (!value) return null;

  let mimeType = 'audio/webm';
  const dataUrlMatch = /^data:([^;,]+)(?:;[^,]*)?;base64,(.*)$/is.exec(value);
  if (dataUrlMatch) {
    mimeType = dataUrlMatch[1].trim().toLowerCase();
    value = dataUrlMatch[2];
  }

  if (!mimeType.startsWith('audio/')) mimeType = 'audio/webm';

  value = value.replace(/\s+/g, '');
  if (!value || value.length % 4 === 1) return null;
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(value)) return null;

  const buffer = Buffer.from(value, 'base64');
  if (buffer.length === 0 || buffer.length > MAX_AUDIO_BYTES) return null;

  return { mimeType, base64: value, size: buffer.length };
}

/* -------------------------------------------------------------------------- */
/* Session mutations                                                          */
/* -------------------------------------------------------------------------- */

function markGuard(socket) {
  if (!guardSockets.has(socket.id)) guardSockets.add(socket.id);
  socket.data.isGuard = true;
}

function startGuard(rawPayload) {
  const payload = rawPayload && typeof rawPayload === 'object' ? rawPayload : {};

  session = createSession();
  session.userName = clampString(payload.userName, 80) || 'Guest';
  session.emergencyContact = clampString(payload.emergencyContact, 120);
  session.secretPhrase = clampString(payload.secretPhrase, 120);
  session.deviceConnected = true;

  broadcast('start-guard');
  return session;
}

function createSmsLog(token, baseUrl, reason) {
  const trackingUrl = `${baseUrl}/track/${token}`;
  const lastLocation = session.locations[session.locations.length - 1];
  const reasonLabel = reason.toLowerCase().replace(/_/g, ' ');
  const mapSuffix = lastLocation
    ? ` | Map: https://www.google.com/maps?q=${lastLocation.lat},${lastLocation.lng}`
    : '';

  return {
    id: newId(),
    channel: 'SMS/WhatsApp',
    provider: 'SIMULATED',
    status: 'SIMULATED',
    to: session.emergencyContact || 'Not configured',
    from: session.userName,
    reason,
    trackingToken: token,
    trackingUrl,
    message:
      `VOXSHIELD SOS — ${session.userName} triggered the ${reasonLabel} alert. ` +
      `Live evidence + GPS: ${trackingUrl}${mapSuffix}`,
    sentAt: nowIso()
  };
}

function triggerSos(rawReason, options) {
  const settings = options && typeof options === 'object' ? options : {};
  const normalizedReason =
    typeof rawReason === 'string' ? rawReason.trim().toUpperCase() : '';
  const reason = SOS_REASONS.has(normalizedReason) ? normalizedReason : 'MANUAL_SIMULATION';

  const baseUrl = String(settings.baseUrl || PUBLIC_URL || `http://localhost:${PORT}`)
    .trim()
    .replace(/\/+$/, '');
  const token = session.trackingToken || crypto.randomBytes(12).toString('hex');

  session.trackingToken = token;
  session.trackingUrl = `${baseUrl}/track/${token}`;
  session.status = 'SOS';
  session.sosReason = reason;
  if (!session.sosAt) session.sosAt = nowIso();

  const alreadyLogged = session.smsLogs.some((log) => log.trackingToken === token);
  if (!alreadyLogged) {
    session.smsLogs.push(createSmsLog(token, baseUrl, reason));
  }

  if (settings.broadcast !== false) broadcast('sos-triggered');
  return session;
}

function appendEvidence(rawPayload, options) {
  const payload = rawPayload && typeof rawPayload === 'object' ? rawPayload : {};
  const settings = options && typeof options === 'object' ? options : {};
  const timestamp = normalizeTimestamp(payload.timestamp);

  let accepted = false;
  let autoSosTriggered = false;

  const text = clampString(payload.text, MAX_TEXT_LENGTH);
  if (text) {
    const secret = session.secretPhrase.toLowerCase();
    const secretPhraseMatch = Boolean(secret) && text.toLowerCase().includes(secret);

    session.transcripts.push({
      id: newId(),
      text,
      timestamp,
      secretPhraseMatch
    });
    accepted = true;

    if (secretPhraseMatch && session.status !== 'SOS') {
      triggerSos('SECRET_PHRASE', {
        baseUrl: settings.baseUrl,
        broadcast: false
      });
      autoSosTriggered = true;
    }
  }

  const lat = toFiniteNumber(payload.lat);
  const lng = toFiniteNumber(payload.lng);
  if (lat !== null && lng !== null && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
    session.locations.push({
      id: newId(),
      lat,
      lng,
      accuracy: toFiniteNumber(payload.accuracy),
      timestamp
    });
    accepted = true;
  }

  const audio = decodeAudioPayload(payload.audioBase64);
  if (audio) {
    const id = newId();
    session.audioChunks.push({
      id,
      mimeType: audio.mimeType,
      size: audio.size,
      base64: audio.base64,
      timestamp,
      audioUrl: `/api/audio/${id}`
    });
    accepted = true;
  }

  if (accepted && session.status === 'SOS') {
    session.deviceConnected = true;
  }

  if (accepted) broadcast('evidence-stream');

  return {
    accepted,
    autoSosTriggered,
    counts: {
      transcripts: session.transcripts.length,
      locations: session.locations.length,
      audioChunks: session.audioChunks.length
    }
  };
}

function resetSession() {
  session = createSession();
  session.deviceConnected = guardSockets.size > 0;

  io.emit('session-reset', { session });
  broadcast('reset-demo');
  return session;
}

function publicTrackingSnapshot() {
  const lastLocation = session.locations[session.locations.length - 1] || null;

  return {
    status: session.status,
    userName: session.userName,
    emergencyContact: session.emergencyContact,
    deviceConnected: session.deviceConnected,
    sosReason: session.sosReason,
    sosAt: session.sosAt,
    startedAt: session.startedAt,
    updatedAt: session.updatedAt,
    lastLocation,
    locations: session.locations,
    transcripts: session.transcripts,
    audio: session.audioChunks.map((chunk) => ({
      id: chunk.id,
      timestamp: chunk.timestamp,
      mimeType: chunk.mimeType,
      size: chunk.size,
      audioUrl: chunk.audioUrl
    })),
    smsLogs: session.smsLogs
  };
}

/* -------------------------------------------------------------------------- */
/* Socket.io                                                                  */
/* -------------------------------------------------------------------------- */

function respond(ack, payload) {
  if (typeof ack === 'function') ack(payload);
}

function on(socket, event, handler) {
  socket.on(event, (payload, ack) => {
    try {
      handler(payload, ack);
    } catch (err) {
      console.error(`[socket] "${event}" failed:`, err);
      respond(ack, { ok: false, error: 'Internal server error' });
    }
  });
}

io.on('connection', (socket) => {
  const roleHeader = socket.handshake.auth && socket.handshake.auth.role;
  const roleQuery = socket.handshake.query && socket.handshake.query.role;
  const role = String(roleHeader || roleQuery || 'dashboard').toLowerCase();

  socket.data.role = role === 'guard' ? 'guard' : 'dashboard';
  socket.data.isGuard = socket.data.role === 'guard';

  if (socket.data.isGuard) {
    guardSockets.add(socket.id);
    if (session.status === 'SOS' && !session.deviceConnected) {
      session.deviceConnected = true;
      broadcast('guard-reconnected');
    }
  }

  socket.emit('session-state', session);
  socket.emit('dashboard-update', { reason: 'connected', session });

  on(socket, 'start-guard', (payload, ack) => {
    markGuard(socket);
    const state = startGuard(payload);
    respond(ack, { ok: true, session: state });
  });

  on(socket, 'sos-triggered', (payload, ack) => {
    markGuard(socket);
    const reason =
      typeof payload === 'string' ? payload : payload && payload.reason;
    const state = triggerSos(reason, { baseUrl: baseUrlFromSocket(socket) });
    respond(ack, { ok: true, session: state });
  });

  on(socket, 'evidence-stream', (payload, ack) => {
    markGuard(socket);
    const result = appendEvidence(payload, { baseUrl: baseUrlFromSocket(socket) });
    respond(ack, { ok: true, ...result });
  });

  on(socket, 'reset-demo', (payload, ack) => {
    const state = resetSession();
    respond(ack, { ok: true, session: state });
  });

  on(socket, 'request-update', (payload, ack) => {
    socket.emit('dashboard-update', { reason: 'requested', session });
    respond(ack, { ok: true, session });
  });

  socket.on('disconnect', (reason) => {
    try {
      guardSockets.delete(socket.id);

      if (!socket.data.isGuard) return;

      if (session.status === 'SOS' && guardSockets.size === 0) {
        session.deviceConnected = false;
        session.updatedAt = nowIso();

        const payload = {
          reason,
          sessionId: session.id,
          status: session.status,
          disconnectedAt: nowIso(),
          message:
            'Guard device went offline. All transcripts, GPS points, and audio evidence remain available.',
          session
        };

        io.emit('device-disconnected', payload);
        io.emit('dashboard-update', { reason: 'device-disconnected', session });
        return;
      }

      if (guardSockets.size === 0 && session.deviceConnected) {
        session.deviceConnected = false;
        broadcast('guard-offline');
      }
    } catch (err) {
      console.error('[socket] disconnect handler failed:', err);
    }
  });
});

/* -------------------------------------------------------------------------- */
/* HTTP middleware and REST API                                               */
/* -------------------------------------------------------------------------- */

app.disable('x-powered-by');
app.use(cors({ origin: CORS_ORIGIN, methods: ['GET', 'POST'] }));
app.use(express.json({ limit: '25mb' }));
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  next();
});

app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    service: 'voxshield',
    status: session.status,
    deviceConnected: session.deviceConnected,
    clientBuilt: fs.existsSync(CLIENT_INDEX),
    uptimeSeconds: Math.round(process.uptime()),
    startedAt: SERVER_STARTED_AT,
    counts: {
      transcripts: session.transcripts.length,
      locations: session.locations.length,
      audioChunks: session.audioChunks.length,
      smsLogs: session.smsLogs.length
    }
  });
});

app.get('/api/session', (req, res) => {
  res.json({ ok: true, session });
});

app.post('/api/start-guard', (req, res) => {
  const state = startGuard(req.body);
  res.json({ ok: true, session: state });
});

app.post('/api/sos', (req, res) => {
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const reason = body.reason || req.query.reason;
  const state = triggerSos(reason, { baseUrl: baseUrlFromRequest(req) });
  res.json({ ok: true, session: state });
});

app.post('/api/evidence', (req, res) => {
  const result = appendEvidence(req.body, { baseUrl: baseUrlFromRequest(req) });
  res.status(result.accepted ? 200 : 400).json({ ok: result.accepted, ...result });
});

app.post('/api/reset-demo', (req, res) => {
  const state = resetSession();
  res.json({ ok: true, session: state });
});

app.get('/api/track/:token', (req, res) => {
  if (!session.trackingToken || req.params.token !== session.trackingToken) {
    return res
      .status(404)
      .json({ ok: false, error: 'Tracking link is invalid or no longer active.' });
  }

  res.json({ ok: true, tracking: publicTrackingSnapshot() });
});

app.get('/api/audio/:id', (req, res) => {
  const chunk = session.audioChunks.find((item) => item.id === req.params.id);
  if (!chunk) {
    return res.status(404).json({ ok: false, error: 'Audio clip not found.' });
  }

  const buffer = Buffer.from(chunk.base64, 'base64');
  res.setHeader('Content-Type', chunk.mimeType || 'audio/webm');
  res.setHeader('Content-Length', buffer.length);
  res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  res.send(buffer);
});

app.use('/api', (req, res) => {
  res.status(404).json({
    ok: false,
    error: `No API route for ${req.method} ${req.originalUrl}`
  });
});

/* -------------------------------------------------------------------------- */
/* Static frontend + SPA fallback                                             */
/* -------------------------------------------------------------------------- */

app.use(
  express.static(CLIENT_DIST, {
    index: false,
    dotfiles: 'ignore',
    maxAge: '1h',
    setHeaders(res, filePath) {
      if (filePath.endsWith('.html')) res.setHeader('Cache-Control', 'no-store');
    }
  })
);

const SPA_ROUTE = /^\/(?!api(?:\/|$)|socket\.io(?:\/|$)).*$/;

app.get(SPA_ROUTE, (req, res) => {
  if (!fs.existsSync(CLIENT_INDEX)) {
    res.setHeader('Cache-Control', 'no-store');
    return res.type('html').send(placeholderPage());
  }

  res.setHeader('Cache-Control', 'no-store');
  res.sendFile(CLIENT_INDEX);
});

app.use((req, res) => {
  res.status(404).json({ ok: false, error: `Not found: ${req.method} ${req.originalUrl}` });
});

app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);

  const status = err.status || err.statusCode || 500;
  if (status >= 500) console.error('[http]', err);

  const message =
    status >= 500
      ? 'Internal server error'
      : err.type === 'entity.too.large'
        ? 'Request body is too large.'
        : err.message || 'Bad request';

  res.status(status).json({ ok: false, error: message });
});

function placeholderPage() {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>VoxShield — API Online</title>
  <style>
    :root { color-scheme: dark; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      display: grid;
      place-items: center;
      padding: 24px;
      background: radial-gradient(circle at 20% 10%, #10263a, #070b12 60%);
      color: #e8eef7;
      font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
    }
    main {
      width: min(620px, 100%);
      padding: 36px;
      border: 1px solid rgba(120, 180, 255, 0.18);
      border-radius: 20px;
      background: rgba(11, 19, 31, 0.82);
      box-shadow: 0 30px 80px rgba(0, 0, 0, 0.45);
    }
    .badge {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      padding: 6px 12px;
      border-radius: 999px;
      background: rgba(48, 209, 140, 0.1);
      color: #5ef0ae;
      font-size: 12px;
      letter-spacing: 0.08em;
      text-transform: uppercase;
    }
    .dot {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      background: #30d18c;
      box-shadow: 0 0 12px #30d18c;
    }
    h1 { margin: 18px 0 8px; font-size: clamp(30px, 6vw, 44px); letter-spacing: -0.02em; }
    p { line-height: 1.65; color: #a8b6c9; }
    pre {
      overflow-x: auto;
      padding: 16px 18px;
      border-radius: 12px;
      border: 1px solid rgba(120, 180, 255, 0.14);
      background: #070d16;
      color: #9fd0ff;
      font-size: 14px;
    }
    a { color: #7cc4ff; }
    .status {
      margin-top: 20px;
      padding-top: 16px;
      border-top: 1px solid rgba(120, 180, 255, 0.12);
      font-size: 13px;
      color: #7f90a6;
    }
  </style>
</head>
<body>
  <main>
    <span class="badge"><span class="dot"></span>Backend online</span>
    <h1>VoxShield</h1>
    <p>The unified server is running on port ${PORT}, but the React frontend has not been built yet.</p>
    <pre><code>cd client
npm install
npm run build</code></pre>
    <p>Then refresh this page. The API is already live at <a href="/api/health">/api/health</a>.</p>
    <div class="status" id="status">Checking session…</div>
  </main>
  <script>
    fetch('/api/health')
      .then(function (response) { return response.json(); })
      .then(function (data) {
        document.getElementById('status').textContent =
          'Session: ' + data.status + ' · Device ' + (data.deviceConnected ? 'connected' : 'disconnected');
      })
      .catch(function () {
        document.getElementById('status').textContent = 'Health check failed.';
      });
  </script>
</body>
</html>`;
}

/* -------------------------------------------------------------------------- */
/* Boot + graceful shutdown                                                   */
/* -------------------------------------------------------------------------- */

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`[voxshield] Port ${PORT} is already in use. Stop the other process or set PORT.`);
  } else {
    console.error('[voxshield] Server error:', err);
  }
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  const clientState = fs.existsSync(CLIENT_INDEX)
    ? CLIENT_DIST
    : 'not built yet (serving placeholder page)';

  console.log('VoxShield unified server');
  console.log(`  Listening : http://localhost:${PORT}`);
  console.log(`  API       : http://localhost:${PORT}/api/health`);
  console.log(`  Socket.io : ws://localhost:${PORT}/socket.io`);
  console.log(`  Frontend  : ${clientState}`);
});

let shuttingDown = false;

function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;

  console.log(`\n[voxshield] ${signal} received, shutting down...`);
  const forceExit = setTimeout(() => process.exit(1), 5000);
  forceExit.unref();

  server.close(() => {
    clearTimeout(forceExit);
    process.exit(0);
  });

  io.close();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

process.on('unhandledRejection', (reason) => {
  console.error('[voxshield] Unhandled promise rejection:', reason);
});