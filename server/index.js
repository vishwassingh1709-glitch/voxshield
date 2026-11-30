'use strict';

const http = require('http');
const path = require('path');

const cors = require('cors');
const express = require('express');
const { Server } = require('socket.io');

const PORT = Number(process.env.PORT) || 5000;
const HOST = '0.0.0.0';

const CLIENT_DIST = path.join(__dirname, '..', 'client', 'dist');
const CLIENT_INDEX = path.join(CLIENT_DIST, 'index.html');

const MAX_LOCATION_HISTORY = 500;
const MAX_AUDIO_CLIPS = 60;
const SESSION_ID_PATTERN = /^[A-Za-z0-9_-]{1,100}$/;

/* -------------------------------------------------------------------------- */
/* In-memory sessions                                                         */
/* sessions[sessionId] = { phone, lat, lng, locationHistory, audioClips,      */
/*                         triggeredAt }                                      */
/* -------------------------------------------------------------------------- */

const sessions = Object.create(null);

function normalizeSessionId(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return SESSION_ID_PATTERN.test(trimmed) ? trimmed : null;
}

function normalizePhone(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  return String(value)
    .replace(/[^\d+]/g, '')
    .slice(0, 20);
}

function normalizeCoordinate(value, limit) {
  const numeric = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(numeric) || Math.abs(numeric) > limit) return null;
  return numeric;
}

function normalizeTimestamp(value) {
  if (value === null || value === undefined || value === '') {
    return new Date().toISOString();
  }

  const date = typeof value === 'number' ? new Date(value) : new Date(String(value));
  return Number.isNaN(date.getTime()) ? new Date().toISOString() : date.toISOString();
}

const AUDIO_DATA_URL_PATTERN = /^data:(audio\/[a-z0-9.+-]+(?:;[a-z0-9=.+-]+)*);base64,([A-Za-z0-9+/=]+)$/i;

function parseAudioDataUrl(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  const match = AUDIO_DATA_URL_PATTERN.exec(trimmed);
  if (!match) return null;
  return { mimeType: match[1], base64: match[2], dataUrl: trimmed };
}

function normalizeAudio(value) {
  const parsed = parseAudioDataUrl(value);
  return parsed ? parsed.dataUrl : null;
}

function addLocation(session, lat, lng, timestamp) {
  session.lat = lat;
  session.lng = lng;
  session.locationHistory.push({ lat, lng, timestamp });

  if (session.locationHistory.length > MAX_LOCATION_HISTORY) {
    session.locationHistory.splice(0, session.locationHistory.length - MAX_LOCATION_HISTORY);
  }
}

function addAudioClip(session, audioBase64, timestamp) {
  session.audioClips.push({
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    audioBase64,
    timestamp
  });

  if (session.audioClips.length > MAX_AUDIO_CLIPS) {
    session.audioClips.splice(0, session.audioClips.length - MAX_AUDIO_CLIPS);
  }
}

function createOrUpdateSession({ sessionId, phone, lat, lng, audioBase64, timestamp }) {
  const isNew = !sessions[sessionId];
  let session = sessions[sessionId];

  if (!session) {
    session = sessions[sessionId] = {
      phone: '',
      lat: null,
      lng: null,
      locationHistory: [],
      audioClips: [],
      triggeredAt: normalizeTimestamp(timestamp)
    };
  }

  if (phone) session.phone = phone;
  if (lat !== null && lng !== null) addLocation(session, lat, lng, normalizeTimestamp(timestamp));
  if (audioBase64) addAudioClip(session, audioBase64, normalizeTimestamp(timestamp));

  return { session, isNew };
}

function sessionRoom(sessionId) {
  return `session:${sessionId}`;
}

function snapshot(sessionId) {
  const session = sessions[sessionId];
  if (!session) return null;

  return {
    sessionId,
    phone: session.phone,
    lat: session.lat,
    lng: session.lng,
    locationHistory: session.locationHistory.slice(),
    audioClips: session.audioClips.slice(),
    triggeredAt: session.triggeredAt
  };
}

/* -------------------------------------------------------------------------- */
/* HTTP + Socket.io transport                                                 */
/* -------------------------------------------------------------------------- */

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*', methods: ['GET', 'POST'] },
  maxHttpBufferSize: 1e7,
  pingTimeout: 60000,
  pingInterval: 25000
});

function broadcastSession(sessionId) {
  const payload = snapshot(sessionId);
  if (payload) io.to(sessionRoom(sessionId)).emit('session-updated', payload);
  return payload;
}

function applySosPayload(payload = {}) {
  const sessionId = normalizeSessionId(payload.sessionId);
  if (!sessionId) return null;

  let lat = normalizeCoordinate(payload.lat, 90);
  let lng = normalizeCoordinate(payload.lng, 180);

  if (lat === 0 && lng === 0) {
    lat = null;
    lng = null;
  }

  const { isNew } = createOrUpdateSession({
    sessionId,
    phone: normalizePhone(payload.phone),
    lat,
    lng,
    audioBase64: normalizeAudio(payload.audioBase64),
    timestamp: payload.timestamp
  });

  broadcastSession(sessionId);

  if (isNew) {
    notifyN8nWebhook(sessionId);
  }

  return sessionId;
}

/* -------------------------------------------------------------------------- */
/* n8n automation webhook                                                     */
/* -------------------------------------------------------------------------- */

async function notifyN8nWebhook(sessionId) {
  const webhookUrl = process.env.N8N_WEBHOOK_URL;
  const session = sessions[sessionId];

  if (!session) return;

  if (!webhookUrl) {
    console.warn('[voxshield] N8N_WEBHOOK_URL is not configured; skipping n8n notification.');
    return;
  }

  const cleanPhone = String(session.phone || '').replace(/\D/g, '');
  const lat = session.lat;
  const lng = session.lng;

  const payload = {
    phone: cleanPhone,
    lat,
    lng,
    mapsUrl: 'https://www.google.com/maps?q=' + lat + ',' + lng,
    liveLink: (process.env.PUBLIC_URL || 'http://localhost:5000') + '/view/' + sessionId,
    audioUrl:
      (process.env.PUBLIC_URL || 'http://localhost:5000') +
      '/api/audio/' +
      sessionId +
      '/latest',
    timestamp: new Date().toISOString()
  };

  try {
    const response = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });

    if (!response.ok) {
      console.error(
        `[voxshield] n8n webhook responded HTTP ${response.status} for session ${sessionId}`
      );
    } else {
      console.log(`[voxshield] n8n webhook notified for session ${sessionId}`);
    }
  } catch (error) {
    console.error(
      `[voxshield] n8n webhook failed for session ${sessionId}:`,
      error && error.message ? error.message : error
    );
  }
}

io.on('connection', (socket) => {
  socket.on('watch-session', (payload = {}) => {
    const sessionId = normalizeSessionId(payload.sessionId);
    if (!sessionId) return;

    socket.join(sessionRoom(sessionId));
    const state = snapshot(sessionId);
    if (state) socket.emit('session-state', state);
  });

  socket.on('unwatch-session', (payload = {}) => {
    const sessionId = normalizeSessionId(payload.sessionId);
    if (sessionId) socket.leave(sessionRoom(sessionId));
  });

  socket.on('sos-triggered', (payload = {}) => {
    applySosPayload(payload);
  });

  socket.on('location-ping', (payload = {}) => {
    const sessionId = normalizeSessionId(payload.sessionId);
    const session = sessionId ? sessions[sessionId] : null;
    if (!session) return;

    const lat = normalizeCoordinate(payload.lat, 90);
    const lng = normalizeCoordinate(payload.lng, 180);
    if (lat === null || lng === null || (lat === 0 && lng === 0)) return;

    addLocation(session, lat, lng, normalizeTimestamp(payload.timestamp));
    broadcastSession(sessionId);
  });

  socket.on('audio-clip', (payload = {}) => {
    const sessionId = normalizeSessionId(payload.sessionId);
    const session = sessionId ? sessions[sessionId] : null;
    if (!session) return;

    const audioBase64 = normalizeAudio(payload.audioBase64);
    if (!audioBase64) return;

    addAudioClip(session, audioBase64, normalizeTimestamp(payload.timestamp));
    broadcastSession(sessionId);
  });
});

/* -------------------------------------------------------------------------- */
/* REST API                                                                   */
/* -------------------------------------------------------------------------- */

app.use(cors());
app.use(express.json({ limit: '25mb' }));

app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    status: 'ok',
    uptime: process.uptime(),
    sessions: Object.keys(sessions).length
  });
});

app.post('/api/sos', (req, res) => {
  const sessionId = normalizeSessionId(req.body && req.body.sessionId);
  if (!sessionId) {
    res.status(400).json({ ok: false, error: 'A valid sessionId is required.' });
    return;
  }

  applySosPayload(req.body);
  res.status(201).json({ ok: true, sessionId, session: snapshot(sessionId) });
});

app.get('/api/session/:sessionId', (req, res) => {
  const sessionId = normalizeSessionId(req.params.sessionId);
  const session = sessionId ? snapshot(sessionId) : null;

  if (!session) {
    res.status(404).json({ ok: false, error: 'Session not found.' });
    return;
  }

  res.json({ ok: true, session });
});

app.get('/api/audio/:sessionId/latest', (req, res) => {
  const sessionId = normalizeSessionId(req.params.sessionId);
  const session = sessionId ? sessions[sessionId] : null;

  if (!session) {
    res.status(404).json({ ok: false, error: 'Session not found.' });
    return;
  }

  const latestClip = session.audioClips[session.audioClips.length - 1];
  const parsed = latestClip ? parseAudioDataUrl(latestClip.audioBase64) : null;

  if (!parsed) {
    res.status(404).json({ ok: false, error: 'No audio clip available yet.' });
    return;
  }

  const audioBuffer = Buffer.from(parsed.base64, 'base64');
  const contentType = parsed.mimeType.toLowerCase().startsWith('audio/webm')
    ? 'audio/webm'
    : parsed.mimeType;

  res.set('Content-Type', contentType);
  res.set('Content-Length', String(audioBuffer.length));
  res.set('Cache-Control', 'no-store');
  res.send(audioBuffer);
});

/* -------------------------------------------------------------------------- */
/* Static frontend + SPA fallback                                             */
/* -------------------------------------------------------------------------- */

app.use(express.static(CLIENT_DIST));

app.get('*', (req, res) => {
  res.sendFile(CLIENT_INDEX);
});

app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);

  const status = err.status || err.statusCode || 500;
  if (status >= 500) console.error('[voxshield]', err);

  res.status(status).json({
    ok: false,
    error:
      status >= 500
        ? 'Internal server error'
        : err.type === 'entity.too.large'
          ? 'Request body is too large.'
          : err.message || 'Bad request'
  });
});

/* -------------------------------------------------------------------------- */
/* Boot + shutdown                                                            */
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
  console.log('VoxShield one-tap emergency server');
  console.log(`  App       : http://localhost:${PORT}`);
  console.log(`  Health    : http://localhost:${PORT}/api/health`);
  console.log(`  Socket.io : ws://localhost:${PORT}/socket.io`);
  console.log(`  Client    : ${CLIENT_DIST}`);
});

let shuttingDown = false;

function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;

  console.log(`\n[voxshield] ${signal} received, shutting down...`);
  const forceExit = setTimeout(() => process.exit(1), 5000);
  forceExit.unref();

  io.close();
  server.close(() => {
    clearTimeout(forceExit);
    process.exit(0);
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('unhandledRejection', (reason) => {
  console.error('[voxshield] Unhandled promise rejection:', reason);
});
