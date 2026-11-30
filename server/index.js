'use strict';

const http = require('http');
const path = require('path');

const cors = require('cors');
const express = require('express');
const { Server } = require('socket.io');

const PORT = Number(process.env.PORT) || 5000;
const HOST = '0.0.0.0';
const BASE_URL = process.env.PUBLIC_URL || `http://localhost:${PORT}`;

const CLIENT_DIST = path.join(__dirname, '..', 'client', 'dist');
const CLIENT_INDEX = path.join(CLIENT_DIST, 'index.html');

const MAX_LOCATION_HISTORY = 720;
const MAX_AUDIO_CLIPS = 120;
const SESSION_ID_PATTERN = /^[A-Za-z0-9_-]{1,100}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/* -------------------------------------------------------------------------- */
/* In-memory sessions                                                         */
/* sessions[sessionId] = {                                                     */
/*   phone, parentEmail, triggeredAt,                                         */
/*   currentLocation: { lat, lng, accuracy, timestamp } | null,               */
/*   locationHistory: [{ lat, lng, accuracy, timestamp }],                    */
/*   audioClips: [{ id, dataUrl, mimeType, timestamp, label }]                */
/* }                                                                          */
/* -------------------------------------------------------------------------- */

const sessions = Object.create(null);

function normalizeSessionId(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return SESSION_ID_PATTERN.test(trimmed) ? trimmed : null;
}

function normalizePhone(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return '';

  let digits = String(value).replace(/\D/g, '');
  if (digits.length === 10) digits = `91${digits}`;
  return digits.slice(0, 15);
}

function normalizeEmail(value) {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 254 || !EMAIL_PATTERN.test(trimmed)) return '';
  return trimmed;
}

function normalizeCoordinate(value, limit) {
  const numeric = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(numeric) || Math.abs(numeric) > limit) return null;
  return numeric;
}

function normalizeAccuracy(value) {
  const numeric = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(numeric) || numeric < 0) return null;
  return Math.round(numeric * 10) / 10;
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

  const base64 = match[2];
  if (!base64) return null;

  return { mimeType: match[1], base64, dataUrl: trimmed };
}

function audioMimeType(parsed) {
  const base = parsed.mimeType.toLowerCase().split(';')[0].trim();
  return base === 'audio/mp4' ? 'audio/mp4' : 'audio/webm';
}

function addLocation(session, location) {
  const { lat, lng, accuracy, timestamp } = location;
  const point = { lat, lng, accuracy, timestamp };

  const last = session.locationHistory[session.locationHistory.length - 1];
  if (last && last.timestamp === timestamp && last.lat === lat && last.lng === lng) {
    return false;
  }

  session.currentLocation = point;
  session.locationHistory.push(point);

  if (session.locationHistory.length > MAX_LOCATION_HISTORY) {
    session.locationHistory.splice(0, session.locationHistory.length - MAX_LOCATION_HISTORY);
  }

  return true;
}

function addAudioClip(session, parsed, timestamp, label, audioId) {
  if (audioId) {
    const key = String(audioId).slice(0, 100);
    if (session.seenClipIds.has(key)) return null;
    session.seenClipIds.add(key);
  }

  const clip = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
    dataUrl: parsed.dataUrl,
    mimeType: audioMimeType(parsed),
    timestamp,
    label:
      label ||
      (session.audioClips.length === 0
        ? 'Pre-SOS 5s Clip'
        : `Live Clip ${session.audioClips.length}`)
  };

  session.audioClips.push(clip);

  if (session.audioClips.length > MAX_AUDIO_CLIPS) {
    session.audioClips.splice(0, session.audioClips.length - MAX_AUDIO_CLIPS);
  }

  return clip;
}

function ensureSession(sessionId, { phone, parentEmail, timestamp } = {}) {
  const isNew = !sessions[sessionId];
  let session = sessions[sessionId];

  if (!session) {
    session = sessions[sessionId] = {
      phone: '',
      parentEmail: '',
      triggeredAt: normalizeTimestamp(timestamp),
      currentLocation: null,
      locationHistory: [],
      audioClips: [],
      seenClipIds: new Set()
    };
  }

  if (phone) session.phone = phone;
  if (parentEmail) session.parentEmail = parentEmail;

  return { session, isNew };
}

function snapshot(sessionId) {
  const session = sessions[sessionId];
  if (!session) return null;

  return {
    sessionId,
    phone: session.phone,
    parentEmail: session.parentEmail,
    triggeredAt: session.triggeredAt,
    currentLocation: session.currentLocation ? { ...session.currentLocation } : null,
    locationHistory: session.locationHistory.map((point) => ({ ...point })),
    audioClips: session.audioClips.map((clip) => ({ ...clip }))
  };
}

/* -------------------------------------------------------------------------- */
/* HTTP + Socket.io transport                                                 */
/* -------------------------------------------------------------------------- */

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*', methods: ['GET', 'POST'] },
  maxHttpBufferSize: 25e6,
  pingTimeout: 60000,
  pingInterval: 25000
});

function broadcastSession(sessionId) {
  const payload = snapshot(sessionId);
  if (payload) io.to(sessionId).emit('session-updated', payload);
  return payload;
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

  const location = session.currentLocation || {};
  const lat = typeof location.lat === 'number' ? location.lat : null;
  const lng = typeof location.lng === 'number' ? location.lng : null;

  const payload = {
    phone: String(session.phone || '').replace(/\D/g, ''),
    parentEmail: session.parentEmail || '',
    lat,
    lng,
    mapsUrl: `https://www.google.com/maps?q=${lat},${lng}`,
    liveLink: `${BASE_URL}/view/${sessionId}`,
    audioUrl: `${BASE_URL}/api/audio/${sessionId}/latest`,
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

/* -------------------------------------------------------------------------- */
/* Payload application                                                       */
/* -------------------------------------------------------------------------- */

function applySosPayload(payload = {}) {
  const sessionId = normalizeSessionId(payload.sessionId);
  if (!sessionId) return null;

  const timestamp = normalizeTimestamp(payload.timestamp);
  const { session, isNew } = ensureSession(sessionId, {
    phone: normalizePhone(payload.phone),
    parentEmail: normalizeEmail(payload.parentEmail),
    timestamp
  });

  if (!isNew) {
    const phone = normalizePhone(payload.phone);
    const parentEmail = normalizeEmail(payload.parentEmail);
    if (phone) session.phone = phone;
    if (parentEmail) session.parentEmail = parentEmail;
  }

  let lat = normalizeCoordinate(payload.lat, 90);
  let lng = normalizeCoordinate(payload.lng, 180);
  if (lat === 0 && lng === 0) {
    lat = null;
    lng = null;
  }

  if (lat !== null && lng !== null) {
    addLocation(session, {
      lat,
      lng,
      accuracy: normalizeAccuracy(payload.accuracy),
      timestamp
    });
  }

  const audio = parseAudioDataUrl(payload.audioBase64);
  if (audio) {
    addAudioClip(session, audio, timestamp, 'Pre-SOS 5s Clip', payload.audioId);
  }

  const triggerAudio = parseAudioDataUrl(payload.triggerAudioBase64);
  if (triggerAudio) {
    addAudioClip(session, triggerAudio, timestamp, 'Live Trigger Clip', payload.triggerAudioId);
  }

  broadcastSession(sessionId);

  if (isNew) {
    void notifyN8nWebhook(sessionId);
  }

  return sessionId;
}

function applyLocationUpdate(payload = {}) {
  const sessionId = normalizeSessionId(payload.sessionId);
  const session = sessionId ? sessions[sessionId] : null;
  if (!session) return null;

  const lat = normalizeCoordinate(payload.lat, 90);
  const lng = normalizeCoordinate(payload.lng, 180);
  if (lat === null || lng === null) return null;

  const changed = addLocation(session, {
    lat,
    lng,
    accuracy: normalizeAccuracy(payload.accuracy),
    timestamp: normalizeTimestamp(payload.timestamp)
  });

  if (changed) broadcastSession(sessionId);
  return changed ? sessionId : null;
}

function applyAudioChunk(payload = {}) {
  const sessionId = normalizeSessionId(payload.sessionId);
  const session = sessionId ? sessions[sessionId] : null;
  if (!session) return null;

  const audio = parseAudioDataUrl(payload.audioBase64);
  if (!audio) return null;

  addAudioClip(
    session,
    audio,
    normalizeTimestamp(payload.timestamp),
    typeof payload.label === 'string' && payload.label.trim() ? payload.label.trim().slice(0, 60) : '',
    payload.audioId
  );

  broadcastSession(sessionId);
  return sessionId;
}

io.on('connection', (socket) => {
  socket.on('watch-session', (payload = {}) => {
    const sessionId = normalizeSessionId(payload.sessionId);
    if (!sessionId) return;

    socket.join(sessionId);
    const state = snapshot(sessionId);
    if (state) socket.emit('session-state', state);
  });

  socket.on('unwatch-session', (payload = {}) => {
    const sessionId = normalizeSessionId(payload.sessionId);
    if (sessionId) socket.leave(sessionId);
  });

  socket.on('sos-triggered', (payload = {}) => {
    applySosPayload(payload);
  });

  socket.on('location-update', (payload = {}) => {
    applyLocationUpdate(payload);
  });

  socket.on('audio-chunk', (payload = {}) => {
    applyAudioChunk(payload);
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

app.post('/api/session/:sessionId/location', (req, res) => {
  const sessionId = normalizeSessionId(req.params.sessionId);
  const session = sessionId ? sessions[sessionId] : null;

  if (!session) {
    res.status(404).json({ ok: false, error: 'Session not found.' });
    return;
  }

  const lat = normalizeCoordinate(req.body && req.body.lat, 90);
  const lng = normalizeCoordinate(req.body && req.body.lng, 180);

  if (lat === null || lng === null) {
    res.status(400).json({ ok: false, error: 'Valid lat and lng are required.' });
    return;
  }

  addLocation(session, {
    lat,
    lng,
    accuracy: normalizeAccuracy(req.body.accuracy),
    timestamp: normalizeTimestamp(req.body.timestamp)
  });

  broadcastSession(sessionId);
  res.status(201).json({ ok: true, sessionId, currentLocation: session.currentLocation });
});

app.post('/api/session/:sessionId/audio', (req, res) => {
  const sessionId = normalizeSessionId(req.params.sessionId);
  const session = sessionId ? sessions[sessionId] : null;

  if (!session) {
    res.status(404).json({ ok: false, error: 'Session not found.' });
    return;
  }

  const audio = parseAudioDataUrl(req.body && req.body.audioBase64);

  if (!audio) {
    res.status(400).json({ ok: false, error: 'A valid audio data URL is required.' });
    return;
  }

  const label =
    typeof req.body.label === 'string' && req.body.label.trim()
      ? req.body.label.trim().slice(0, 60)
      : '';

  const clip = addAudioClip(
    session,
    audio,
    normalizeTimestamp(req.body.timestamp),
    label,
    req.body.audioId
  );

  broadcastSession(sessionId);
  res.status(201).json({
    ok: true,
    sessionId,
    clipId: clip ? clip.id : null,
    duplicate: !clip,
    clipCount: session.audioClips.length
  });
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
  const parsed = latestClip ? parseAudioDataUrl(latestClip.dataUrl) : null;

  if (!parsed) {
    res.status(404).json({ ok: false, error: 'No audio clip available yet.' });
    return;
  }

  const audioBuffer = Buffer.from(parsed.base64, 'base64');

  res.set('Content-Type', latestClip.mimeType || audioMimeType(parsed));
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
  console.log('VoxShield voice guard server');
  console.log(`  App       : ${BASE_URL}`);
  console.log(`  Health    : ${BASE_URL}/api/health`);
  console.log(`  Socket.io : ws://localhost:${PORT}/socket.io`);
  console.log(`  Client    : ${CLIENT_DIST}`);
  if (!process.env.N8N_WEBHOOK_URL) {
    console.log('  n8n       : N8N_WEBHOOK_URL not set — webhook dispatch disabled.');
  }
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
