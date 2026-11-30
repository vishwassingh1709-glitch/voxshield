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

const DANGER_KEYWORDS = [
  'bachao',
  'help',
  'chhodo',
  'gaadi roko',
  'roko',
  'galat rasta',
  'galat',
  'police',
  'save me',
  'mat karo',
  'door hato',
  'dar lag raha'
];

/* -------------------------------------------------------------------------- */
/* In-memory session state                                                    */
/* -------------------------------------------------------------------------- */

function freshSessionState() {
  return {
    status: 'SAFE',
    deviceConnected: false,
    guardSocketId: null,
    secretPhrase: '',
    contactName: '',
    triggerReason: null,
    triggeredAt: null,
    currentLocation: null,
    locationHistory: [],
    transcripts: [],
    audioClips: []
  };
}

let sessionState = freshSessionState();

function nextId() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function normalizeTimestamp(value) {
  if (value === null || value === undefined || value === '') {
    return new Date().toISOString();
  }

  const date = typeof value === 'number' ? new Date(value) : new Date(String(value));
  return Number.isNaN(date.getTime()) ? new Date().toISOString() : date.toISOString();
}

function normalizeLocation(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (typeof raw.lat !== 'number' || typeof raw.lng !== 'number') return null;
  if (!Number.isFinite(raw.lat) || !Number.isFinite(raw.lng)) return null;
  if (raw.lat < -90 || raw.lat > 90 || raw.lng < -180 || raw.lng > 180) return null;

  return {
    lat: raw.lat,
    lng: raw.lng,
    accuracy:
      typeof raw.accuracy === 'number' && Number.isFinite(raw.accuracy) ? raw.accuracy : null,
    speed: typeof raw.speed === 'number' && Number.isFinite(raw.speed) ? raw.speed : null,
    timestamp: normalizeTimestamp(raw.timestamp)
  };
}

function rememberLocation(location) {
  sessionState.currentLocation = location;
  sessionState.locationHistory.push({
    lat: location.lat,
    lng: location.lng,
    timestamp: location.timestamp
  });

  if (sessionState.locationHistory.length > MAX_LOCATION_HISTORY) {
    sessionState.locationHistory.splice(
      0,
      sessionState.locationHistory.length - MAX_LOCATION_HISTORY
    );
  }
}

function findMatchedKeywords(text) {
  const haystack = text.toLowerCase();
  const candidates = [...DANGER_KEYWORDS];

  const phrase = typeof sessionState.secretPhrase === 'string' ? sessionState.secretPhrase.trim() : '';
  if (phrase) {
    candidates.push(phrase);
    for (const word of phrase.split(/\s+/)) {
      if (word.length >= 3) candidates.push(word);
    }
  }

  const seen = new Set();
  return candidates.filter((candidate) => {
    const needle = candidate.toLowerCase().trim();
    if (!needle || seen.has(needle)) return false;
    seen.add(needle);
    return haystack.includes(needle);
  });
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

io.on('connection', (socket) => {
  socket.emit('sync-state', sessionState);

  socket.on('request-sync', () => {
    socket.emit('sync-state', sessionState);
  });

  socket.on('guard-armed', (payload = {}) => {
    sessionState.deviceConnected = true;
    sessionState.guardSocketId = socket.id;
    sessionState.secretPhrase =
      typeof payload.secretPhrase === 'string' ? payload.secretPhrase : '';
    sessionState.contactName =
      typeof payload.contactName === 'string' ? payload.contactName : '';

    const location = normalizeLocation(payload.location);
    if (location) rememberLocation(location);

    io.emit('sync-state', sessionState);
  });

  socket.on('location-ping', (payload = {}) => {
    if (typeof payload.lat !== 'number' || typeof payload.lng !== 'number') return;
    if (Number.isNaN(payload.lat) || Number.isNaN(payload.lng)) return;

    const location = normalizeLocation(payload);
    if (!location) return;

    sessionState.currentLocation = location;
    sessionState.locationHistory.push({
      lat: location.lat,
      lng: location.lng,
      timestamp: payload.timestamp || new Date().toISOString()
    });
    if (sessionState.locationHistory.length > MAX_LOCATION_HISTORY) {
      sessionState.locationHistory.splice(
        0,
        sessionState.locationHistory.length - MAX_LOCATION_HISTORY
      );
    }

    io.emit('location-updated', {
      currentLocation: sessionState.currentLocation,
      locationHistory: sessionState.locationHistory
    });
  });

  socket.on('sos-triggered', (payload = {}) => {
    sessionState.status = 'SOS_ACTIVE';
    sessionState.triggerReason = payload.reason || 'Voice Distress Triggered';
    sessionState.triggeredAt = payload.timestamp || new Date().toISOString();

    const location = normalizeLocation(payload.location);
    if (location) rememberLocation(location);

    io.emit('sos-alert', sessionState);
    io.emit('sync-state', sessionState);
  });

  socket.on('evidence-packet', (payload = {}) => {
    const location = normalizeLocation(payload.location);
    if (location) rememberLocation(location);

    const text = typeof payload.transcript === 'string' ? payload.transcript.trim() : '';
    if (text.length > 0) {
      const matchedKeywords = findMatchedKeywords(text);
      sessionState.transcripts.push({
        id: nextId(),
        text,
        isDanger: matchedKeywords.length > 0,
        matchedKeywords,
        timestamp: payload.timestamp || new Date().toISOString()
      });
    }

    if (
      typeof payload.audioBase64 === 'string' &&
      payload.audioBase64.startsWith('data:audio')
    ) {
      sessionState.audioClips.push({
        id: nextId(),
        audioBase64: payload.audioBase64,
        timestamp: payload.timestamp || new Date().toISOString()
      });
    }

    io.emit('new-evidence', sessionState);
  });

  socket.on('reset-session', () => {
    sessionState = freshSessionState();
    io.emit('sync-state', sessionState);
  });

  socket.on('disconnect', () => {
    if (socket.id !== sessionState.guardSocketId) return;

    sessionState.deviceConnected = false;
    if (sessionState.status === 'SOS_ACTIVE') {
      sessionState.status = 'DISCONNECTED_LOCKED';
    }

    io.emit('sync-state', sessionState);
  });
});

/* -------------------------------------------------------------------------- */
/* REST + static frontend                                                     */
/* -------------------------------------------------------------------------- */

app.use(cors());
app.use(express.json({ limit: '25mb' }));

app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    status: sessionState.status,
    uptime: process.uptime()
  });
});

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
  console.log('VoxShield unified server');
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