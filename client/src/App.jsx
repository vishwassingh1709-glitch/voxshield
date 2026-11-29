import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

/* -------------------------------------------------------------------------- */
/* Socket — relative URL, works on localhost:5000 and any deployed HTTPS host  */
/* -------------------------------------------------------------------------- */

const socket = io({
  transports: ['websocket', 'polling'],
  reconnectionDelayMax: 4000
});

/* -------------------------------------------------------------------------- */
/* Demo configuration                                                         */
/* -------------------------------------------------------------------------- */

const DEFAULT_FORM = {
  userName: 'Ananya Sharma',
  emergencyContact: 'Mom (+91 9876543210)',
  secretPhrase: 'Bhaiya agle chauraha par rokna'
};

const DEMO_LINE_ONE = 'Bhaiya agle chauraha par rokna';
const DEMO_LINE_TWO =
  'Yeh gaadi galat raste par ja rahi hai, gaadi number UP 70 AB 1234';

const SPEECH_CONFIRMATION = 'Guard mode active. Listening silently.';

const SIMULATED_ROUTE = [
  { lat: 25.4358, lng: 81.8463 },
  { lat: 25.4372, lng: 81.8481 },
  { lat: 25.4386, lng: 81.85 },
  { lat: 25.4401, lng: 81.8522 },
  { lat: 25.4417, lng: 81.8541 },
  { lat: 25.443, lng: 81.8563 },
  { lat: 25.4446, lng: 81.8582 },
  { lat: 25.4462, lng: 81.8601 },
  { lat: 25.4478, lng: 81.862 },
  { lat: 25.4494, lng: 81.8642 }
];

const HINDI_ALIASES = {
  भैया: 'bhaiya',
  भाई: 'bhaiya',
  अगले: 'agle',
  अगला: 'agla',
  चौराहा: 'chauraha',
  चौराहे: 'chauraha',
  पर: 'par',
  रोकना: 'rokna',
  रोको: 'roko',
  गाड़ी: 'gaadi',
  गाड़ी: 'gaadi',
  गलत: 'galat',
  रास्ता: 'rasta',
  रास्ते: 'raste',
  बचाओ: 'bachao',
  छोड़ो: 'chhodo',
  मदद: 'help',
  नंबर: 'number',
  पुलिस: 'police',
  कोई: 'koi',
  है: 'hai'
};

const DISTRESS_WORDS = [
  'bachao',
  'bacchao',
  'bacha lo',
  'chhodo',
  'chodo',
  'help',
  'madad',
  'galat rasta',
  'galat raste',
  'gaadi roko',
  'roko',
  'police',
  'koi hai'
];

const DANGER_HIGHLIGHTS = [
  'galat rasta',
  'galat raste',
  'galat raaste',
  'bachao',
  'chhodo',
  'help',
  'number',
  'roko',
  'बचाओ',
  'छोड़ो',
  'मदद',
  'रोको',
  'गलत रास्ता',
  'नंबर'
].sort((a, b) => b.length - a.length);

const RECOGNITION_START_DELAY = 350;
const CLIP_DURATION_MS = 3000;
const SHOUT_COOLDOWN_MS = 6000;
const MAX_TEXT_LENGTH = 4000;

/* -------------------------------------------------------------------------- */
/* Pure helpers                                                               */
/* -------------------------------------------------------------------------- */

const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const DANGER_SPLIT_REGEX = new RegExp(
  `(${DANGER_HIGHLIGHTS.map(escapeRegExp).join('|')})`,
  'gi'
);
const DANGER_EXACT_REGEX = new RegExp(
  `^(?:${DANGER_HIGHLIGHTS.map(escapeRegExp).join('|')})$`,
  'i'
);

const clockFormatter = new Intl.DateTimeFormat(undefined, {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit'
});

const dateTimeFormatter = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit'
});

function formatClock(value) {
  if (!value) return '--:--:--';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '--:--:--' : clockFormatter.format(date);
}

function formatDateTime(value) {
  if (!value) return '--';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '--' : dateTimeFormatter.format(date);
}

function normalizeWords(text) {
  return String(text || '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => HINDI_ALIASES[word] || word)
    .join(' ');
}

function wordOverlap(text, phrase) {
  const spoken = new Set(normalizeWords(text).split(' ').filter(Boolean));
  const target = normalizeWords(phrase).split(' ').filter(Boolean);
  if (!spoken.size || !target.length) return 0;
  const matched = target.reduce((count, word) => count + (spoken.has(word) ? 1 : 0), 0);
  return matched / target.length;
}

function containsDistress(text) {
  const padded = ` ${normalizeWords(text)} `;
  return DISTRESS_WORDS.some((word) => padded.includes(` ${word} `));
}

function detectTrigger(text, secretPhrase) {
  if (!text) return null;
  if (wordOverlap(text, secretPhrase) >= 0.65) return 'SECRET_PHRASE';
  if (containsDistress(text)) return 'PANIC_PITCH';
  return null;
}

function transcriptSegments(text) {
  return String(text || '')
    .split(DANGER_SPLIT_REGEX)
    .filter(Boolean)
    .map((part) => ({ text: part, danger: DANGER_EXACT_REGEX.test(part) }));
}

function audioSource(chunk) {
  if (!chunk) return '';
  const candidate = chunk.audioBase64 || chunk.base64;
  if (typeof candidate === 'string' && candidate.startsWith('data:')) return candidate;
  if (typeof candidate === 'string' && candidate.length) {
    return `data:${chunk.mimeType || 'audio/webm'};base64,${candidate}`;
  }
  return chunk.audioUrl || '';
}

function sleep(ms) {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

function detectCapabilities() {
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  return {
    speechRecognition: Boolean(Recognition),
    geolocation: Boolean(navigator.geolocation),
    wakeLock: typeof navigator !== 'undefined' && 'wakeLock' in navigator,
    mediaRecorder: typeof window.MediaRecorder !== 'undefined',
    audioContext: Boolean(window.AudioContext || window.webkitAudioContext),
    speechSynthesis: 'speechSynthesis' in window
  };
}

/* -------------------------------------------------------------------------- */
/* Audio helpers                                                              */
/* -------------------------------------------------------------------------- */

function bytesToBase64(bytes) {
  let binary = '';
  const step = 0x8000;
  for (let index = 0; index < bytes.length; index += step) {
    binary += String.fromCharCode.apply(null, bytes.subarray(index, index + step));
  }
  return window.btoa(binary);
}

function buildDemoWav(frequency) {
  const sampleRate = 8000;
  const seconds = 3;
  const sampleCount = sampleRate * seconds;
  const buffer = new ArrayBuffer(44 + sampleCount * 2);
  const view = new DataView(buffer);

  const writeAscii = (offset, value) => {
    for (let index = 0; index < value.length; index += 1) {
      view.setUint8(offset + index, value.charCodeAt(index));
    }
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + sampleCount * 2, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(36, 'data');
  view.setUint32(40, sampleCount * 2, true);

  for (let index = 0; index < sampleCount; index += 1) {
    const time = index / sampleRate;
    const attack = Math.min(1, time / 0.18);
    const release = Math.min(1, (seconds - time) / 0.3);
    const envelope = Math.max(0, attack * release);
    const tone =
      Math.sin(2 * Math.PI * frequency * time) * 0.14 +
      Math.sin(2 * Math.PI * frequency * 0.5 * time) * 0.05;
    const noise = (Math.random() * 2 - 1) * 0.012;
    const sample = Math.max(-1, Math.min(1, (tone + noise) * envelope));
    view.setInt16(44 + index * 2, Math.round(sample * 0x7fff), true);
  }

  return `data:audio/wav;base64,${bytesToBase64(new Uint8Array(buffer))}`;
}

let demoAudioCache = null;

function getDemoAudio() {
  if (!demoAudioCache) {
    demoAudioCache = [buildDemoWav(196), buildDemoWav(262), buildDemoWav(330)];
  }
  return demoAudioCache;
}

function blobToDataUrl(blob) {
  return new Promise((resolve) => {
    try {
      const reader = new FileReader();
      reader.onloadend = () => {
        resolve(typeof reader.result === 'string' ? reader.result : null);
      };
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    } catch {
      resolve(null);
    }
  });
}

function recordClip(stream, durationMs = CLIP_DURATION_MS) {
  return new Promise((resolve) => {
    if (!stream || typeof window.MediaRecorder === 'undefined') {
      resolve(null);
      return;
    }

    let recorder;
    let settled = false;
    let stopTimer = null;

    const finish = (value) => {
      if (settled) return;
      settled = true;
      if (stopTimer) window.clearTimeout(stopTimer);
      resolve(value);
    };

    try {
      const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'];
      const mimeType = candidates.find((type) => {
        try {
          return window.MediaRecorder.isTypeSupported(type);
        } catch {
          return false;
        }
      });

      recorder = mimeType
        ? new window.MediaRecorder(stream, { mimeType })
        : new window.MediaRecorder(stream);

      const chunks = [];

      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) chunks.push(event.data);
      };

      recorder.onerror = () => finish(null);

      recorder.onstop = async () => {
        try {
          if (!chunks.length) {
            finish(null);
            return;
          }
          const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
          const dataUrl = await blobToDataUrl(blob);
          finish(dataUrl);
        } catch {
          finish(null);
        }
      };

      recorder.start();
      stopTimer = window.setTimeout(() => {
        try {
          if (recorder.state !== 'inactive') recorder.stop();
        } catch {
          finish(null);
        }
      }, durationMs);
    } catch {
      finish(null);
    }
  });
}

/* -------------------------------------------------------------------------- */
/* Hooks                                                                      */
/* -------------------------------------------------------------------------- */

function useRoute() {
  const [path, setPath] = useState(() => window.location.pathname || '/');

  useEffect(() => {
    const sync = () => setPath(window.location.pathname || '/');
    window.addEventListener('popstate', sync);
    return () => window.removeEventListener('popstate', sync);
  }, []);

  const navigate = useCallback((nextPath, options = {}) => {
    if (!nextPath) return;
    if (window.location.pathname !== nextPath) {
      window.history[options.replace ? 'replaceState' : 'pushState']({}, '', nextPath);
      setPath(nextPath);
      window.scrollTo(0, 0);
    }
  }, []);

  return [path, navigate];
}

function useVoxShieldState() {
  const [session, setSession] = useState(null);
  const [connected, setConnected] = useState(socket.connected);
  const [lastEvent, setLastEvent] = useState(null);
  const [deviceEvent, setDeviceEvent] = useState(null);

  useEffect(() => {
    const handleConnect = () => setConnected(true);
    const handleDisconnect = () => setConnected(false);
    const handleSession = (next) => {
      if (next) setSession(next);
    };
    const handleUpdate = (payload) => {
      if (!payload) return;
      if (payload.session) setSession(payload.session);
      setLastEvent({ reason: payload.reason || 'update', at: Date.now() });
    };
    const handleDeviceDisconnected = (payload) => {
      if (payload?.session) setSession(payload.session);
      setDeviceEvent(payload ? { ...payload, receivedAt: Date.now() } : null);
    };
    const handleReset = (payload) => {
      if (payload?.session) setSession(payload.session);
      setDeviceEvent(null);
    };

    socket.on('connect', handleConnect);
    socket.on('disconnect', handleDisconnect);
    socket.on('session-state', handleSession);
    socket.on('dashboard-update', handleUpdate);
    socket.on('device-disconnected', handleDeviceDisconnected);
    socket.on('session-reset', handleReset);

    socket.emit('request-update');

    return () => {
      socket.off('connect', handleConnect);
      socket.off('disconnect', handleDisconnect);
      socket.off('session-state', handleSession);
      socket.off('dashboard-update', handleUpdate);
      socket.off('device-disconnected', handleDeviceDisconnected);
      socket.off('session-reset', handleReset);
    };
  }, []);

  return { session, connected, lastEvent, deviceEvent };
}

function requestDemoReset() {
  try {
    socket.emit('reset-demo');
  } catch {
    /* The local reset below still clears all client-side state. */
  }
}

/* -------------------------------------------------------------------------- */
/* Shell components                                                           */
/* -------------------------------------------------------------------------- */

function ShieldMark({ className = 'h-5 w-5' }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M12 3.2 19 5.7v5.6c0 4.4-2.9 7.9-7 9.5-4.1-1.6-7-5.1-7-9.5V5.7L12 3.2Z" />
      <path d="m9.1 12.3 1.9 1.9 4-4.3" />
    </svg>
  );
}

function Header({ route, onNavigate, session, connected, onReset }) {
  const onGuard = route === '/guard';
  const onDashboard = route === '/dashboard' || route.startsWith('/track/');
  const status = session?.status || 'SAFE';

  return (
    <header className="sticky top-0 z-50 border-b border-white/[0.06] bg-oled/80 backdrop-blur-xl">
      <div className="mx-auto flex w-full max-w-7xl flex-wrap items-center gap-x-4 gap-y-3 px-4 py-3 sm:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-500/10 text-emerald-400 ring-1 ring-inset ring-emerald-500/25">
            <ShieldMark className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <div className="flex items-baseline gap-2">
              <h1 className="truncate text-base font-bold tracking-tight text-zinc-50">
                VoxShield
              </h1>
              <span className="hidden text-[9px] font-semibold uppercase tracking-[0.22em] text-zinc-600 sm:inline">
                Silent Safety
              </span>
            </div>
            <p className="truncate text-[10px] uppercase tracking-[0.16em] text-zinc-600">
              Zero-touch voice emergency
            </p>
          </div>
        </div>

        <nav
          aria-label="VoxShield views"
          className="order-3 flex w-full items-center gap-1 rounded-xl border border-white/[0.07] bg-black/30 p-1 sm:order-2 sm:ml-4 sm:w-auto"
        >
          <button
            type="button"
            onClick={() => onNavigate('/guard')}
            aria-current={onGuard ? 'page' : undefined}
            className={`flex flex-1 items-center justify-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold transition-colors sm:flex-none ${
              onGuard
                ? 'bg-emerald-500/15 text-emerald-300 ring-1 ring-inset ring-emerald-500/25'
                : 'text-zinc-500 hover:text-zinc-200'
            }`}
          >
            <span className="h-1.5 w-1.5 rounded-full bg-current" />
            Victim Phone
            <span className="hidden text-[9px] font-medium text-zinc-600 md:inline">/guard</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('/dashboard')}
            aria-current={onDashboard ? 'page' : undefined}
            className={`flex flex-1 items-center justify-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold transition-colors sm:flex-none ${
              onDashboard
                ? 'bg-emerald-500/15 text-emerald-300 ring-1 ring-inset ring-emerald-500/25'
                : 'text-zinc-500 hover:text-zinc-200'
            }`}
          >
            <span className="h-1.5 w-1.5 rounded-full bg-current" />
            Guardian Dashboard
            <span className="hidden text-[9px] font-medium text-zinc-600 md:inline">
              /dashboard
            </span>
          </button>
        </nav>

        <div className="order-2 ml-auto flex items-center gap-2 sm:order-3">
          <span
            className={`chip hidden sm:inline-flex ${
              connected ? 'text-emerald-400' : 'text-amber-400'
            }`}
            title={connected ? 'Realtime link established' : 'Reconnecting to VoxShield'}
          >
            <span className={`h-1.5 w-1.5 rounded-full ${connected ? 'bg-emerald-400' : 'bg-amber-400'}`} />
            {connected ? 'Link live' : 'Reconnecting'}
          </span>
          <span
            className={`chip hidden lg:inline-flex ${
              status === 'SOS' ? 'text-red-400' : 'text-zinc-400'
            }`}
          >
            {status}
          </span>
          <button type="button" onClick={onReset} className="btn-danger px-3 py-2 text-xs">
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              className="h-3.5 w-3.5"
              aria-hidden="true"
            >
              <path d="M3 12a9 9 0 1 0 3-6.7M3 4v5h5" />
            </svg>
            Reset Demo
          </button>
        </div>
      </div>
    </header>
  );
}

function StatCard({ label, value, accent = 'text-zinc-100', hint }) {
  return (
    <div className="stat-card">
      <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-zinc-600">
        {label}
      </p>
      <p className={`mt-1 text-2xl font-bold tabular-nums ${accent}`}>{value}</p>
      {hint ? <p className="mt-0.5 text-[10px] text-zinc-600">{hint}</p> : null}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Guard client                                                               */
/* -------------------------------------------------------------------------- */

function StealthOverlay({ onExit }) {
  const [now, setNow] = useState(() => new Date());
  const [battery, setBattery] = useState({ level: null, charging: false });
  const batteryManagerRef = useRef(null);
  const lastTapRef = useRef(0);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    let cancelled = false;
    let manager = null;
    const update = () => {
      if (manager && !cancelled) {
        setBattery({ level: manager.level, charging: manager.charging });
      }
    };

    try {
      if (typeof navigator.getBattery === 'function') {
        navigator.getBattery().then((result) => {
          if (cancelled) return;
          manager = result;
          batteryManagerRef.current = result;
          update();
          manager.addEventListener('levelchange', update);
          manager.addEventListener('chargingchange', update);
        });
      }
    } catch {
      /* Optional API. */
    }

    return () => {
      cancelled = true;
      if (manager) {
        manager.removeEventListener('levelchange', update);
        manager.removeEventListener('chargingchange', update);
      }
    };
  }, []);

  const percent = battery.level === null ? null : Math.round(battery.level * 100);
  const hours = String(now.getHours()).padStart(2, '0');
  const minutes = String(now.getMinutes()).padStart(2, '0');
  const seconds = String(now.getSeconds()).padStart(2, '0');

  const handleTap = () => {
    const stamp = Date.now();
    if (stamp - lastTapRef.current < 450) {
      lastTapRef.current = 0;
      onExit();
      return;
    }
    lastTapRef.current = stamp;
  };

  return (
    <div
      className="fixed inset-0 z-[200] flex select-none flex-col bg-black text-zinc-500"
      style={{ paddingTop: 'env(safe-area-inset-top)', paddingBottom: 'env(safe-area-inset-bottom)' }}
      aria-label="Stealth lock screen"
    >
      <div className="flex items-center justify-end px-6 pt-6 sm:px-10 sm:pt-8">
        <div className="flex items-center gap-2 opacity-30">
          <span className="text-[11px] font-medium tabular-nums">
            {percent === null ? '—' : `${percent}%`}
            {battery.charging ? ' · charging' : ''}
          </span>
          <span className="relative flex h-3 w-6 items-center rounded-[3px] border border-zinc-600 p-[1.5px]">
            <span
              className="h-full rounded-[1px] bg-zinc-500 transition-[width] duration-500"
              style={{ width: `${percent === null ? 60 : Math.max(6, percent)}%` }}
            />
            <span className="absolute -right-[3px] top-1/2 h-1.5 w-[2px] -translate-y-1/2 rounded-r-sm bg-zinc-600" />
          </span>
        </div>
      </div>

      <div className="flex flex-1 items-center justify-center">
        <button
          type="button"
          onClick={handleTap}
          className="stealth-clock rounded-2xl px-6 py-4 text-center text-white/30 transition-opacity hover:text-white/40 focus-visible:outline-none"
          aria-label="Stealth clock. Double tap to exit stealth mode."
          title="Double-tap clock to exit stealth"
        >
          <span className="block text-[clamp(4rem,18vw,7.5rem)] font-extralight leading-none tracking-[0.06em]">
            {hours}:{minutes}
            <span className="stealth-cursor ml-1 align-top text-[0.28em]">{seconds}</span>
          </span>
        </button>
      </div>

      <div className="flex justify-center pb-8 sm:pb-10">
        <p className="text-[10px] font-medium uppercase tracking-[0.28em] text-zinc-800">
          Double-tap clock to exit stealth
        </p>
      </div>

      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_45%,rgba(16,185,129,0.035),transparent_38%)]" />
    </div>
  );
}

const STATUS_LABELS = {
  speech: {
    idle: 'Idle',
    starting: 'Starting',
    listening: 'Listening',
    unsupported: 'Unsupported',
    denied: 'Permission denied',
    'no-mic': 'No microphone',
    reconnecting: 'Reconnecting'
  },
  gps: {
    idle: 'Idle',
    starting: 'Locating',
    searching: 'Locating',
    live: 'GPS locked',
    simulated: 'Demo route'
  },
  mic: {
    idle: 'Idle',
    starting: 'Requesting',
    live: 'Microphone live',
    denied: 'Permission denied',
    unsupported: 'Unsupported'
  }
};

function StatusRow({ label, state, tone }) {
  const toneClass =
    tone === 'good'
      ? 'bg-emerald-400'
      : tone === 'warn'
        ? 'bg-amber-400'
        : tone === 'bad'
          ? 'bg-red-400'
          : 'bg-zinc-500';

  return (
    <div className="flex items-center justify-between gap-3 py-1.5">
      <span className="text-xs text-zinc-500">{label}</span>
      <span className="flex items-center gap-1.5 text-[11px] font-medium text-zinc-300">
        <span className={`h-1.5 w-1.5 rounded-full ${toneClass}`} />
        {state}
      </span>
    </div>
  );
}

function GuardPage({ onNavigate }) {
  const [form, setForm] = useState(DEFAULT_FORM);
  const [active, setActive] = useState(false);
  const [stealth, setStealth] = useState(false);
  const [muted, setMuted] = useState(false);
  const [simulating, setSimulating] = useState(false);
  const [simStep, setSimStep] = useState(0);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [status, setStatus] = useState({ speech: 'idle', gps: 'idle', mic: 'idle' });

  const capabilities = useMemo(() => detectCapabilities(), []);

  const activeRef = useRef(false);
  const formRef = useRef(form);
  const mutedRef = useRef(muted);
  const recognitionRef = useRef(null);
  const recognitionBlockedRef = useRef(false);
  const recognitionRestartRef = useRef(null);
  const mediaStreamRef = useRef(null);
  const audioContextRef = useRef(null);
  const analyserTimerRef = useRef(null);
  const baselineRef = useRef(0.015);
  const shoutCooldownRef = useRef(0);
  const monitorStartedAtRef = useRef(0);
  const wakeLockRef = useRef(null);
  const geolocationWatchRef = useRef(null);
  const gpsFallbackTimerRef = useRef(null);
  const realLocationRef = useRef(null);
  const routeIndexRef = useRef(0);
  const pendingTextRef = useRef('');
  const latestTextRef = useRef('');
  const sosTriggeredRef = useRef(false);
  const streamingRef = useRef(false);
  const streamRunRef = useRef(0);
  const simTimersRef = useRef([]);
  const simRunRef = useRef(0);

  useEffect(() => {
    formRef.current = form;
  }, [form]);

  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);

  const updateStatus = useCallback((patch) => {
    setStatus((current) => ({ ...current, ...patch }));
  }, []);

  const acquireWakeLock = useCallback(async () => {
    try {
      if (!('wakeLock' in navigator)) return;
      if (wakeLockRef.current) return;
      wakeLockRef.current = await navigator.wakeLock.request('screen');
      wakeLockRef.current.addEventListener('release', () => {
        wakeLockRef.current = null;
      });
    } catch {
      wakeLockRef.current = null;
    }
  }, []);

  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState === 'visible' && activeRef.current) {
        acquireWakeLock();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, [acquireWakeLock]);

  const speakConfirmation = useCallback(() => {
    if (mutedRef.current) return;
    try {
      if (!('speechSynthesis' in window)) return;
      const synth = window.speechSynthesis;
      synth.cancel();
      const utterance = new SpeechSynthesisUtterance(SPEECH_CONFIRMATION);
      utterance.lang = 'en-IN';
      utterance.rate = 0.96;
      utterance.pitch = 0.92;
      utterance.volume = 0.9;
      synth.speak(utterance);
    } catch {
      /* Voice confirmation is a progressive enhancement. */
    }
  }, []);

  const getNextCoordinates = useCallback(() => {
    const real = realLocationRef.current;
    if (real && Date.now() - real.at < 20000) {
      return { lat: real.lat, lng: real.lng, accuracy: real.accuracy ?? 8 };
    }

    const point = SIMULATED_ROUTE[routeIndexRef.current % SIMULATED_ROUTE.length];
    routeIndexRef.current += 1;
    return { lat: point.lat, lng: point.lng, accuracy: 8 };
  }, []);

  const startGps = useCallback(() => {
    if (!navigator.geolocation) {
      updateStatus({ gps: 'simulated' });
      return;
    }

    updateStatus({ gps: 'searching' });
    try {
      geolocationWatchRef.current = navigator.geolocation.watchPosition(
        (position) => {
          realLocationRef.current = {
            lat: position.coords.latitude,
            lng: position.coords.longitude,
            accuracy: position.coords.accuracy,
            at: Date.now()
          };
          updateStatus({ gps: 'live' });
        },
        () => {
          updateStatus({ gps: 'simulated' });
        },
        { enableHighAccuracy: true, timeout: 7000, maximumAge: 3000 }
      );
    } catch {
      updateStatus({ gps: 'simulated' });
    }

    gpsFallbackTimerRef.current = window.setTimeout(() => {
      setStatus((current) =>
        current.gps === 'live' ? current : { ...current, gps: 'simulated' }
      );
    }, 5000);
  }, [updateStatus]);

  const emitEvidence = useCallback((payload) => {
    try {
      socket.emit('evidence-stream', payload);
    } catch {
      /* Socket.io buffers while offline; failures are non-fatal. */
    }
  }, []);

  const runStreamingLoop = useCallback(
    async (runId) => {
      streamingRef.current = true;

      while (
        streamingRef.current &&
        activeRef.current &&
        runId === streamRunRef.current
      ) {
        const text = pendingTextRef.current.trim();
        pendingTextRef.current = '';

        let audioBase64 = null;
        if (mediaStreamRef.current) {
          audioBase64 = await recordClip(mediaStreamRef.current, CLIP_DURATION_MS);
        }

        if (!streamingRef.current || runId !== streamRunRef.current) break;

        const coordinates = getNextCoordinates();
        const payload = {
          ...coordinates,
          timestamp: Date.now(),
          ...(text ? { text } : {}),
          ...(audioBase64 ? { audioBase64 } : {})
        };

        emitEvidence(payload);

        if (!mediaStreamRef.current) await sleep(CLIP_DURATION_MS);
      }
    },
    [emitEvidence, getNextCoordinates]
  );

  const triggerSos = useCallback(
    (reason, triggerText) => {
      if (sosTriggeredRef.current) return;
      sosTriggeredRef.current = true;

      try {
        socket.emit('sos-triggered', { reason });
      } catch {
        /* Non-fatal. */
      }

      const text = (triggerText || pendingTextRef.current || latestTextRef.current || '')
        .trim();
      if (text) {
        pendingTextRef.current = '';
        emitEvidence({
          text,
          ...getNextCoordinates(),
          timestamp: Date.now()
        });
      }

      if (!streamingRef.current) {
        streamRunRef.current += 1;
        runStreamingLoop(streamRunRef.current);
      }
    },
    [emitEvidence, getNextCoordinates, runStreamingLoop]
  );

  const startShoutDetector = useCallback(
    (stream) => {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!stream || !AudioContextClass || analyserTimerRef.current) return;

      try {
        const context = new AudioContextClass();
        const source = context.createMediaStreamSource(stream);
        const analyser = context.createAnalyser();
        analyser.fftSize = 1024;
        source.connect(analyser);
        audioContextRef.current = context;

        const samples = new Uint8Array(analyser.fftSize);
        let calibrationFrames = 0;

        analyserTimerRef.current = window.setInterval(() => {
          if (!activeRef.current) return;
          try {
            analyser.getByteTimeDomainData(samples);
            let sum = 0;
            for (let index = 0; index < samples.length; index += 1) {
              const normalized = (samples[index] - 128) / 128;
              sum += normalized * normalized;
            }
            const rms = Math.sqrt(sum / samples.length);

            if (calibrationFrames < 30) {
              baselineRef.current = baselineRef.current * 0.8 + rms * 0.2;
              calibrationFrames += 1;
              return;
            }

            baselineRef.current = baselineRef.current * 0.97 + rms * 0.03;

            const stamp = Date.now();
            const monitoring = stamp - monitorStartedAtRef.current > 2600;
            const speaking = Boolean(window.speechSynthesis?.speaking);
            const spike =
              rms > 0.24 &&
              rms > baselineRef.current * 3.4 &&
              stamp - shoutCooldownRef.current > SHOUT_COOLDOWN_MS;

            if (monitoring && !speaking && spike) {
              shoutCooldownRef.current = stamp;
              triggerSos('PANIC_PITCH');
            }
          } catch {
            /* Keep the guard alive if analysis fails transiently. */
          }
        }, 120);

        if (typeof context.resume === 'function') {
          Promise.resolve(context.resume()).catch(() => {});
        }
      } catch {
        analyserTimerRef.current = null;
      }
    },
    [triggerSos]
  );

  const ensureMediaStream = useCallback(async () => {
    if (mediaStreamRef.current) return mediaStreamRef.current;

    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        updateStatus({ mic: 'unsupported' });
        return null;
      }

      updateStatus({ mic: 'starting' });
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: false
        }
      });
      mediaStreamRef.current = stream;
      updateStatus({ mic: 'live' });
      startShoutDetector(stream);
      return stream;
    } catch {
      updateStatus({ mic: 'denied' });
      return null;
    }
  }, [startShoutDetector, updateStatus]);

  const startSpeechRecognition = useCallback(() => {
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Recognition) {
      updateStatus({ speech: 'unsupported' });
      return;
    }

    recognitionBlockedRef.current = false;

    let recognition;
    try {
      recognition = new Recognition();
    } catch {
      updateStatus({ speech: 'unsupported' });
      return;
    }

    recognition.lang = 'hi-IN';
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;
    recognitionRef.current = recognition;

    recognition.onstart = () => updateStatus({ speech: 'listening' });

    recognition.onresult = (event) => {
      let finalText = '';
      let interimText = '';

      for (let index = event.resultIndex; index < event.results.length; index += 1) {
        const result = event.results[index];
        const text = result[0]?.transcript || '';
        if (result.isFinal) finalText += ` ${text}`;
        else interimText += ` ${text}`;
      }

      const combined = `${finalText} ${interimText}`.trim();
      if (!combined) return;

      latestTextRef.current = combined;
      const reason = detectTrigger(combined, formRef.current.secretPhrase);
      if (reason) triggerSos(reason, combined);

      if (finalText.trim()) {
        pendingTextRef.current = `${pendingTextRef.current} ${finalText}`
          .trim()
          .slice(-MAX_TEXT_LENGTH);
      }
    };

    recognition.onerror = (event) => {
      const code = event?.error;
      if (code === 'not-allowed' || code === 'service-not-allowed') {
        recognitionBlockedRef.current = true;
        updateStatus({ speech: 'denied' });
      } else if (code === 'audio-capture') {
        updateStatus({ speech: 'no-mic' });
      } else if (code === 'network') {
        updateStatus({ speech: 'reconnecting' });
      }
    };

    recognition.onend = () => {
      if (!activeRef.current || recognitionBlockedRef.current) return;
      recognitionRestartRef.current = window.setTimeout(() => {
        if (!activeRef.current || recognitionBlockedRef.current) return;
        try {
          recognition.start();
        } catch {
          updateStatus({ speech: 'reconnecting' });
        }
      }, RECOGNITION_START_DELAY);
    };

    try {
      recognition.start();
    } catch {
      updateStatus({ speech: 'reconnecting' });
    }
  }, [triggerSos, updateStatus]);

  const beginMonitoring = useCallback(
    async ({ announce = true, enterStealth = true } = {}) => {
      if (activeRef.current) {
        if (enterStealth) setStealth(true);
        return;
      }

      const config = {
        userName: (form.userName || DEFAULT_FORM.userName).trim(),
        emergencyContact: (form.emergencyContact || DEFAULT_FORM.emergencyContact).trim(),
        secretPhrase: (form.secretPhrase || DEFAULT_FORM.secretPhrase).trim()
      };

      formRef.current = config;
      setForm(config);
      setStatus({ speech: 'starting', gps: 'starting', mic: 'starting' });

      activeRef.current = true;
      setActive(true);
      sosTriggeredRef.current = false;
      streamingRef.current = false;
      pendingTextRef.current = '';
      latestTextRef.current = '';
      routeIndexRef.current = 0;
      realLocationRef.current = null;
      monitorStartedAtRef.current = Date.now();
      shoutCooldownRef.current = 0;
      baselineRef.current = 0.015;

      try {
        socket.emit('start-guard', config);
      } catch {
        /* Non-fatal. */
      }

      if (enterStealth) setStealth(true);
      if (announce) speakConfirmation();

      acquireWakeLock();
      startGps();
      ensureMediaStream();
      startSpeechRecognition();
    },
    [
      acquireWakeLock,
      ensureMediaStream,
      form,
      speakConfirmation,
      startGps,
      startSpeechRecognition
    ]
  );

  const clearSimulation = useCallback(() => {
    simRunRef.current += 1;
    simTimersRef.current.forEach((timer) => window.clearTimeout(timer));
    simTimersRef.current = [];
    setSimulating(false);
    setSimStep(0);
  }, []);

  const runSimulation = useCallback(async () => {
    if (!activeRef.current) {
      await beginMonitoring({ announce: false, enterStealth: false });
    }

    clearSimulation();
    const runId = simRunRef.current;
    const audio = getDemoAudio();
    setSimulating(true);
    setSimStep(1);

    const schedule = (delay, callback) => {
      const timer = window.setTimeout(() => {
        if (!activeRef.current || simRunRef.current !== runId) return;
        callback();
      }, delay);
      simTimersRef.current.push(timer);
    };

    schedule(800, () => {
      setSimStep(1);
      sosTriggeredRef.current = true;
      try {
        socket.emit('sos-triggered', { reason: 'SECRET_PHRASE' });
      } catch {
        /* Non-fatal. */
      }
      emitEvidence({
        text: DEMO_LINE_ONE,
        audioBase64: audio[0],
        ...getNextCoordinates(),
        timestamp: Date.now()
      });
    });

    schedule(3500, () => {
      setSimStep(2);
      emitEvidence({
        text: DEMO_LINE_TWO,
        audioBase64: audio[1],
        ...getNextCoordinates(),
        timestamp: Date.now()
      });
    });

    schedule(6200, () => {
      setSimStep(3);
      emitEvidence({
        audioBase64: audio[2],
        ...getNextCoordinates(),
        timestamp: Date.now()
      });
    });

    schedule(9200, () => {
      setSimulating(false);
      setSimStep(0);
    });
  }, [beginMonitoring, clearSimulation, emitEvidence, getNextCoordinates]);

  const disposeGuard = useCallback(() => {
    activeRef.current = false;
    streamingRef.current = false;
    streamRunRef.current += 1;
    simRunRef.current += 1;
    simTimersRef.current.forEach((timer) => window.clearTimeout(timer));
    simTimersRef.current = [];

    if (recognitionRestartRef.current) {
      window.clearTimeout(recognitionRestartRef.current);
      recognitionRestartRef.current = null;
    }
    try {
      recognitionRef.current?.abort();
    } catch {
      /* Ignore. */
    }
    recognitionRef.current = null;

    if (analyserTimerRef.current) {
      window.clearInterval(analyserTimerRef.current);
      analyserTimerRef.current = null;
    }

    try {
      audioContextRef.current?.close();
    } catch {
      /* Ignore. */
    }
    audioContextRef.current = null;

    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((track) => track.stop());
      mediaStreamRef.current = null;
    }

    try {
      wakeLockRef.current?.release();
    } catch {
      /* Ignore. */
    }
    wakeLockRef.current = null;

    if (
      geolocationWatchRef.current !== null &&
      typeof navigator.geolocation?.clearWatch === 'function'
    ) {
      navigator.geolocation.clearWatch(geolocationWatchRef.current);
    }
    geolocationWatchRef.current = null;

    if (gpsFallbackTimerRef.current) {
      window.clearTimeout(gpsFallbackTimerRef.current);
      gpsFallbackTimerRef.current = null;
    }
  }, []);

  useEffect(() => disposeGuard, [disposeGuard]);

  useEffect(() => {
    const handleSessionReset = () => {
      disposeGuard();
      setActive(false);
      setStealth(false);
      setSimulating(false);
      setSimStep(0);
      setDrawerOpen(false);
      setStatus({ speech: 'idle', gps: 'idle', mic: 'idle' });
      try {
        window.speechSynthesis?.cancel();
      } catch {
        /* Ignore. */
      }
    };

    socket.on('session-reset', handleSessionReset);
    return () => socket.off('session-reset', handleSessionReset);
  }, [disposeGuard]);

  const speechTone =
    status.speech === 'listening'
      ? 'good'
      : ['denied', 'unsupported', 'no-mic'].includes(status.speech)
        ? 'bad'
        : status.speech === 'reconnecting'
          ? 'warn'
          : 'neutral';

  const micTone =
    status.mic === 'live'
      ? 'good'
      : ['denied', 'unsupported'].includes(status.mic)
        ? 'bad'
        : 'neutral';

  const gpsTone =
    status.gps === 'live'
      ? 'good'
      : status.gps === 'simulated'
        ? 'warn'
        : 'neutral';

  return (
    <div className="relative mx-auto w-full max-w-6xl px-4 pb-32 pt-6 sm:px-6 sm:pt-8">
      {!active ? (
        <div className="grid gap-5 lg:grid-cols-[1.15fr_0.85fr]">
          <section className="panel overflow-hidden">
            <div className="border-b border-white/[0.06] px-5 py-5 sm:px-7">
              <p className="text-[10px] font-semibold uppercase tracking-[0.24em] text-emerald-400">
                Victim Phone · /guard
              </p>
              <h2 className="mt-2 text-2xl font-bold tracking-tight text-zinc-50">
                Silent guard setup
              </h2>
              <p className="mt-2 max-w-xl text-sm leading-relaxed text-zinc-500">
                Activate once. VoxShield listens in the background and only calls for help when
                your secret phrase, a distress phrase, or a sudden shout is detected.
              </p>
            </div>

            <div className="space-y-5 px-5 py-6 sm:px-7">
              <div>
                <label className="field-label" htmlFor="user-name">
                  User Name
                </label>
                <input
                  id="user-name"
                  className="field-input"
                  value={form.userName}
                  onChange={(event) =>
                    setForm((current) => ({ ...current, userName: event.target.value }))
                  }
                  placeholder="Ananya Sharma"
                  autoComplete="name"
                />
              </div>

              <div>
                <label className="field-label" htmlFor="emergency-contact">
                  Emergency Contact
                </label>
                <input
                  id="emergency-contact"
                  className="field-input"
                  value={form.emergencyContact}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      emergencyContact: event.target.value
                    }))
                  }
                  placeholder="Mom (+91 9876543210)"
                  autoComplete="tel"
                />
              </div>

              <div>
                <label className="field-label" htmlFor="secret-phrase">
                  Secret Code Phrase
                </label>
                <textarea
                  id="secret-phrase"
                  className="field-input min-h-[84px] resize-none"
                  value={form.secretPhrase}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      secretPhrase: event.target.value
                    }))
                  }
                  placeholder="Bhaiya agle chauraha par rokna"
                  rows={3}
                />
                <p className="mt-2 text-[11px] leading-relaxed text-zinc-600">
                  Say this naturally. A 65% word match silently raises the SOS. Hindi and Hinglish
                  distress words work too.
                </p>
              </div>

              <div className="flex items-center justify-between gap-4 rounded-xl border border-white/[0.06] bg-black/25 px-4 py-3">
                <div>
                  <p className="text-xs font-semibold text-zinc-300">Voice confirmation</p>
                  <p className="mt-0.5 text-[11px] text-zinc-600">
                    {muted ? 'Muted — activation stays silent' : 'Speaks “Guard mode active. Listening silently.”'}
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={!muted}
                  aria-label="Toggle voice confirmation"
                  onClick={() => setMuted((current) => !current)}
                  className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${
                    muted ? 'bg-zinc-700' : 'bg-emerald-500'
                  }`}
                >
                  <span
                    className={`absolute top-0.5 h-5 w-5 rounded-full bg-black/80 shadow transition-transform ${
                      muted ? 'left-0.5' : 'left-[22px]'
                    }`}
                  />
                </button>
              </div>

              <button
                type="button"
                onClick={() => beginMonitoring({ announce: true, enterStealth: true })}
                className="btn-primary w-full py-4 text-base"
              >
                <ShieldMark className="h-5 w-5" />
                Activate Guard Mode
              </button>

              <p className="text-center text-[10px] leading-relaxed text-zinc-700">
                Activation requests microphone, location, and screen wake lock. Unsupported features
                fall back automatically — the demo never blocks.
              </p>
            </div>
          </section>

          <aside className="space-y-5">
            <section className="panel p-5">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-zinc-200">Device capabilities</h3>
                <span className="chip text-emerald-400">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                  Auto fallback
                </span>
              </div>
              <div className="mt-3 divide-y divide-white/[0.05]">
                <StatusRow
                  label="Speech recognition"
                  state={capabilities.speechRecognition ? 'Supported' : 'Simulation only'}
                  tone={capabilities.speechRecognition ? 'good' : 'warn'}
                />
                <StatusRow
                  label="GPS positioning"
                  state={capabilities.geolocation ? 'Available' : 'Demo route'}
                  tone={capabilities.geolocation ? 'good' : 'warn'}
                />
                <StatusRow
                  label="Screen wake lock"
                  state={capabilities.wakeLock ? 'Available' : 'Optional'}
                  tone={capabilities.wakeLock ? 'good' : 'neutral'}
                />
                <StatusRow
                  label="Audio recorder"
                  state={capabilities.mediaRecorder ? 'Available' : 'Text & GPS only'}
                  tone={capabilities.mediaRecorder ? 'good' : 'warn'}
                />
                <StatusRow
                  label="Shout analyser"
                  state={capabilities.audioContext ? 'Available' : 'Optional'}
                  tone={capabilities.audioContext ? 'good' : 'neutral'}
                />
              </div>
            </section>

            <section className="panel border-red-500/15 p-5">
              <div className="flex items-center gap-2">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-red-500/10 text-red-400">
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.7"
                    className="h-4 w-4"
                    aria-hidden="true"
                  >
                    <path d="M12 3v10m0 4.5v.5" strokeLinecap="round" />
                    <circle cx="12" cy="12" r="9" />
                  </svg>
                </span>
                <h3 className="text-sm font-semibold text-zinc-200">Evaluator quick test</h3>
              </div>
              <p className="mt-2 text-xs leading-relaxed text-zinc-500">
                No microphone? Runs a realistic 9-second Hinglish sequence and streams transcripts,
                audio evidence, and moving GPS to the dashboard.
              </p>
              <button
                type="button"
                onClick={runSimulation}
                disabled={simulating}
                className="btn-ghost mt-4 w-full border-red-500/20 text-red-200 hover:border-red-500/35 hover:bg-red-500/10"
              >
                <span className="live-dot bg-red-400 text-red-400" />
                {simulating ? `Demo running · step ${simStep}/3` : 'Simulate Voice Trigger (Hinglish Demo)'}
              </button>
            </section>

            <section className="panel p-5">
              <h3 className="text-sm font-semibold text-zinc-200">How triggering works</h3>
              <ul className="mt-3 space-y-2.5 text-[11px] leading-relaxed text-zinc-500">
                <li className="flex gap-2">
                  <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-emerald-400" />
                  Secret phrase word overlap at 65% or higher.
                </li>
                <li className="flex gap-2">
                  <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-emerald-400" />
                  Hinglish distress words: bachao, chhodo, help, galat rasta, gaadi roko, roko.
                </li>
                <li className="flex gap-2">
                  <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-emerald-400" />
                  Sudden high-decibel shout spike detected by the Web Audio analyser.
                </li>
                <li className="flex gap-2">
                  <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-amber-400" />
                  Real triggers are silent: no sound, vibration, banner, or screen change.
                </li>
              </ul>
            </section>
          </aside>
        </div>
      ) : (
        <div className="space-y-5">
          <section className="panel overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.06] px-5 py-4 sm:px-6">
              <div className="flex items-center gap-3">
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/10 text-emerald-400 ring-1 ring-inset ring-emerald-500/25">
                  <span className="live-dot bg-emerald-400 text-emerald-400" />
                </span>
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-emerald-400">
                    Guard active
                  </p>
                  <h2 className="text-lg font-bold tracking-tight text-zinc-50">
                    Listening silently
                  </h2>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setStealth(true)}
                  className="btn-ghost px-3 py-2 text-xs"
                >
                  Re-enter stealth
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('/dashboard')}
                  className="btn-primary px-3 py-2 text-xs"
                >
                  Open dashboard
                </button>
              </div>
            </div>

            <div className="grid gap-5 p-5 sm:p-6 lg:grid-cols-[1fr_0.8fr]">
              <div>
                <div className="rounded-xl border border-emerald-500/15 bg-emerald-500/[0.04] px-4 py-3">
                  <p className="text-xs font-semibold text-emerald-300">
                    Monitoring {form.userName || 'guard device'}
                  </p>
                  <p className="mt-1 text-[11px] leading-relaxed text-zinc-500">
                    Evidence is streaming to the guardian dashboard. This screen stays quiet by
                    design — even during an SOS. Double-tap the stealth clock to return here.
                  </p>
                </div>

                <div className="mt-4 divide-y divide-white/[0.05]">
                  <StatusRow
                    label="Voice recognition"
                    state={STATUS_LABELS.speech[status.speech] || status.speech}
                    tone={speechTone}
                  />
                  <StatusRow
                    label="Microphone"
                    state={STATUS_LABELS.mic[status.mic] || status.mic}
                    tone={micTone}
                  />
                  <StatusRow
                    label="Location"
                    state={STATUS_LABELS.gps[status.gps] || status.gps}
                    tone={gpsTone}
                  />
                  <StatusRow
                    label="Wake lock"
                    state={wakeLockRef.current ? 'Screen held awake' : 'Best effort'}
                    tone={wakeLockRef.current ? 'good' : 'neutral'}
                  />
                </div>

                <div className="mt-5 rounded-xl border border-white/[0.06] bg-black/25 px-4 py-3">
                  <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-zinc-600">
                    Secret phrase
                  </p>
                  <p className="mt-1.5 text-sm font-medium text-zinc-300">
                    “{form.secretPhrase}”
                  </p>
                  <p className="mt-1 text-[10px] text-zinc-600">
                    Emergency contact: {form.emergencyContact}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={runSimulation}
                  disabled={simulating}
                  className="btn-ghost mt-4 w-full border-red-500/20 text-red-200 hover:border-red-500/35 hover:bg-red-500/10"
                >
                  <span className="live-dot bg-red-400 text-red-400" />
                  {simulating
                    ? `Demo sequence running · step ${simStep}/3`
                    : 'Simulate Voice Trigger (Hinglish Demo)'}
                </button>
              </div>

              <div className="rounded-xl border border-white/[0.06] bg-black/30 p-4">
                <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-zinc-600">
                  What happens on trigger
                </p>
                <ol className="mt-3 space-y-3 text-[11px] leading-relaxed text-zinc-500">
                  <li className="flex gap-2.5">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-500/10 text-[10px] font-bold text-emerald-400">
                      1
                    </span>
                    A silent SOS is sent — the phone shows nothing.
                  </li>
                  <li className="flex gap-2.5">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-500/10 text-[10px] font-bold text-emerald-400">
                      2
                    </span>
                    Every 3 seconds: speech transcript, a recorded clip, and live GPS coordinates.
                  </li>
                  <li className="flex gap-2.5">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-500/10 text-[10px] font-bold text-emerald-400">
                      3
                    </span>
                    The guardian dashboard maps the route and can play every audio clip.
                  </li>
                  <li className="flex gap-2.5">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-amber-500/10 text-[10px] font-bold text-amber-400">
                      4
                    </span>
                    Closing this tab preserves the evidence and flags the device as disconnected.
                  </li>
                </ol>
                <p className="mt-4 rounded-lg border border-white/[0.05] bg-white/[0.02] px-3 py-2 text-[10px] leading-relaxed text-zinc-600">
                  Prototype: dispatch is simulated locally. No data leaves this server.
                </p>
              </div>
            </div>
          </section>
        </div>
      )}

      {stealth ? <StealthOverlay onExit={() => setStealth(false)} /> : null}

      {simulating ? (
        <div className="fixed bottom-24 left-1/2 z-40 w-[min(92vw,26rem)] -translate-x-1/2 rounded-xl border border-red-500/20 bg-black/85 px-4 py-3 shadow-2xl backdrop-blur-md">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <span className="live-dot bg-red-400 text-red-400" />
              <p className="text-[11px] font-semibold text-zinc-200">
                Hinglish demo voice sequence
              </p>
            </div>
            <span className="text-[10px] font-medium tabular-nums text-red-300">
              {simStep}/3
            </span>
          </div>
          <div className="mt-2 h-1 overflow-hidden rounded-full bg-white/10">
            <div
              className="h-full rounded-full bg-red-400 transition-[width] duration-500"
              style={{ width: `${(simStep / 3) * 100}%` }}
            />
          </div>
          <p className="mt-2 text-[10px] leading-relaxed text-zinc-500">
            Streaming transcript, playable audio, and moving GPS to the dashboard.
          </p>
        </div>
      ) : null}

      {active && !stealth ? (
        <div className="fixed inset-x-0 bottom-0 z-30 pointer-events-none">
          <div className="mx-auto w-full max-w-6xl px-4 pb-3 sm:px-6">
            <div className="pointer-events-auto flex justify-end">
              <div className="w-full max-w-md">
                {drawerOpen ? (
                  <div className="mb-2 rounded-2xl border border-white/[0.08] bg-[#0b0c0d]/95 p-3.5 shadow-2xl backdrop-blur-xl">
                    <div className="flex items-center justify-between">
                      <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-zinc-500">
                        Evaluator quick test
                      </p>
                      <button
                        type="button"
                        onClick={() => setDrawerOpen(false)}
                        className="text-zinc-600 transition-colors hover:text-zinc-300"
                        aria-label="Close quick test drawer"
                      >
                        <svg
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.8"
                          className="h-4 w-4"
                          aria-hidden="true"
                        >
                          <path d="M6 6l12 12M18 6 6 18" strokeLinecap="round" />
                        </svg>
                      </button>
                    </div>
                    <p className="mt-1.5 text-[10px] leading-relaxed text-zinc-600">
                      A 9-second simulated call: secret phrase, then a moving-vehicle distress
                      line.
                    </p>
                    <button
                      type="button"
                      onClick={runSimulation}
                      disabled={simulating}
                      className="btn-ghost mt-2.5 w-full border-red-500/20 py-2 text-[11px] text-red-200 hover:border-red-500/35 hover:bg-red-500/10"
                    >
                      {simulating ? `Running · step ${simStep}/3` : 'Run Hinglish demo'}
                    </button>
                  </div>
                ) : null}
                <button
                  type="button"
                  onClick={() => setDrawerOpen((current) => !current)}
                  className="ml-auto flex items-center gap-2 rounded-t-xl border border-b-0 border-white/[0.07] bg-[#0b0c0d]/90 px-3 py-1.5 text-[10px] font-medium text-zinc-500 backdrop-blur-md transition-colors hover:text-zinc-300"
                >
                  <span className="h-1 w-6 rounded-full bg-zinc-700" />
                  Evaluator quick test
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Guardian dashboard                                                         */
/* -------------------------------------------------------------------------- */

let alertAudioContext = null;

function ensureAlertContext() {
  try {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return null;
    if (!alertAudioContext) alertAudioContext = new AudioContextClass();
    return alertAudioContext;
  } catch {
    return null;
  }
}

function playAlertBeep() {
  try {
    const context = ensureAlertContext();
    if (!context) return;
    if (typeof context.resume === 'function') context.resume().catch(() => {});
    const start = context.currentTime + 0.02;

    [0, 0.24, 0.48].forEach((offset) => {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = 'sine';
      oscillator.frequency.setValueAtTime(880, start + offset);
      gain.gain.setValueAtTime(0.0001, start + offset);
      gain.gain.exponentialRampToValueAtTime(0.16, start + offset + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + offset + 0.19);
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start(start + offset);
      oscillator.stop(start + offset + 0.21);
    });
  } catch {
    /* Audio alerts are optional. */
  }
}

function DashboardMap({ locations, visible }) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const markerRef = useRef(null);
  const polylineRef = useRef(null);
  const centeredRef = useRef(false);

  useEffect(() => {
    if (!containerRef.current) return undefined;

    const center = [SIMULATED_ROUTE[0].lat, SIMULATED_ROUTE[0].lng];
    const map = L.map(containerRef.current, {
      zoomControl: true,
      attributionControl: true,
      preferCanvas: true
    }).setView(center, 15);

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
    }).addTo(map);

    L.polyline(
      SIMULATED_ROUTE.map((point) => [point.lat, point.lng]),
      {
        color: '#10b981',
        weight: 1,
        opacity: 0.3,
        dashArray: '4 7',
        interactive: false
      }
    ).addTo(map);

    const icon = L.divIcon({
      className: 'vox-marker-wrap',
      html: '<div class="vox-marker"><span></span></div>',
      iconSize: [22, 22],
      iconAnchor: [11, 11]
    });

    markerRef.current = L.marker(center, { icon, interactive: false }).addTo(map);
    polylineRef.current = L.polyline([], {
      color: '#10b981',
      weight: 3,
      opacity: 0.9,
      lineJoin: 'round'
    }).addTo(map);

    mapRef.current = map;
    const resizeTimer = window.setTimeout(() => map.invalidateSize(), 150);

    return () => {
      window.clearTimeout(resizeTimer);
      map.remove();
      mapRef.current = null;
      markerRef.current = null;
      polylineRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!visible || !mapRef.current) return undefined;
    const timer = window.setTimeout(() => mapRef.current?.invalidateSize(), 90);
    return () => window.clearTimeout(timer);
  }, [visible]);

  useEffect(() => {
    const map = mapRef.current;
    const marker = markerRef.current;
    const polyline = polylineRef.current;
    if (!map || !marker || !polyline) return;

    const points = (Array.isArray(locations) ? locations : []).filter(
      (point) => Number.isFinite(point.lat) && Number.isFinite(point.lng)
    );
    const latlngs = points.map((point) => [point.lat, point.lng]);

    polyline.setLatLngs(latlngs);

    if (!latlngs.length) {
      centeredRef.current = false;
      marker.setLatLng([SIMULATED_ROUTE[0].lat, SIMULATED_ROUTE[0].lng]);
      if (visible) {
        map.setView([SIMULATED_ROUTE[0].lat, SIMULATED_ROUTE[0].lng], 15, {
          animate: false
        });
      }
      return;
    }

    const latest = latlngs[latlngs.length - 1];
    marker.setLatLng(latest);

    if (!visible) return;

    if (!centeredRef.current) {
      centeredRef.current = true;
      map.setView(latest, 15, { animate: false });
    } else {
      map.panTo(latest, { animate: true, duration: 0.6 });
    }
  }, [locations, visible]);

  return <div ref={containerRef} className="h-[300px] w-full sm:h-[360px]" />;
}

function StatusBanner({ session, status, connected, beepOn, onToggleBeep }) {
  const disconnected = status === 'SOS' && session?.deviceConnected === false;
  const sos = status === 'SOS' && !disconnected;
  const reasonLabel = session?.sosReason
    ? session.sosReason.toLowerCase().replace(/_/g, ' ')
    : 'emergency';

  const containerClass = disconnected
    ? 'border-amber-500/35 bg-amber-500/[0.07]'
    : sos
      ? 'sos-flash border-red-500/50'
      : 'border-emerald-500/20 bg-emerald-500/[0.05]';

  const iconClass = disconnected
    ? 'bg-amber-500/15 text-amber-300 ring-amber-500/25'
    : sos
      ? 'bg-red-500/15 text-red-300 ring-red-500/30'
      : 'bg-emerald-500/10 text-emerald-400 ring-emerald-500/25';

  return (
    <section className={`rounded-2xl border px-4 py-4 sm:px-5 sm:py-5 ${containerClass}`}>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 items-start gap-3">
          <span
            className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ring-1 ring-inset ${iconClass}`}
          >
            {disconnected ? (
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
                className="h-5 w-5"
                aria-hidden="true"
              >
                <rect x="5" y="10" width="14" height="10" rx="2" />
                <path d="M8 10V7a4 4 0 0 1 8 0v3" strokeLinecap="round" />
              </svg>
            ) : sos ? (
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
                className="h-5 w-5"
                aria-hidden="true"
              >
                <path d="M12 4v9m0 4v.5" strokeLinecap="round" />
                <circle cx="12" cy="12" r="9" />
              </svg>
            ) : (
              <ShieldMark className="h-5 w-5" />
            )}
          </span>

          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-[9px] font-bold uppercase tracking-[0.22em] text-zinc-500">
                Live status
              </p>
              <span className={`chip ${connected ? 'text-emerald-400' : 'text-amber-400'}`}>
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    connected ? 'bg-emerald-400' : 'bg-amber-400'
                  }`}
                />
                {connected ? 'Realtime' : 'Reconnecting'}
              </span>
            </div>
            <h2
              className={`mt-1 text-base font-extrabold tracking-tight sm:text-lg ${
                disconnected
                  ? 'text-amber-200'
                  : sos
                    ? 'text-red-200'
                    : 'text-emerald-200'
              }`}
            >
              {disconnected
                ? 'DEVICE DISCONNECTED — EVIDENCE LOCKED IN CLOUD'
                : sos
                  ? 'CRITICAL SOS TRIGGERED'
                  : 'SAFE — PASSIVE MONITORING'}
            </h2>
            <p className="mt-1 max-w-3xl text-xs leading-relaxed text-zinc-500">
              {disconnected
                ? 'The guard phone went offline mid-stream. Every transcript, GPS point, and audio clip remains locked in and playable below.'
                : sos
                  ? `${session?.userName || 'Guard device'} raised a ${reasonLabel} alert at ${formatClock(
                      session?.sosAt
                    )}. Live evidence is streaming now.`
                  : session?.userName
                    ? `${session.userName} is protected. VoxShield is listening silently for the secret phrase, distress words, or a shout.`
                    : 'Waiting for the guard phone to activate. Open /guard to arm the silent listener.'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {sos ? (
            <span className="chip border-red-500/25 text-red-300">
              <span className="live-dot bg-red-400 text-red-400" />
              Streaming
            </span>
          ) : null}
          <button
            type="button"
            onClick={onToggleBeep}
            aria-pressed={beepOn}
            className={`chip transition-colors ${
              beepOn
                ? 'border-emerald-500/25 text-emerald-300'
                : 'text-zinc-500 hover:text-zinc-300'
            }`}
            title="Toggle audible SOS alert"
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
              className="h-3.5 w-3.5"
              aria-hidden="true"
            >
              {beepOn ? (
                <>
                  <path d="M5 9v6h4l5 4V5L9 9H5Z" />
                  <path d="M17 9a4 4 0 0 1 0 6M19.5 6.5a8 8 0 0 1 0 11" strokeLinecap="round" />
                </>
              ) : (
                <>
                  <path d="M5 9v6h4l5 4V5L9 9H5Z" />
                  <path d="m17 9 4 6m0-6-4 6" strokeLinecap="round" />
                </>
              )}
            </svg>
            Alert beep {beepOn ? 'on' : 'off'}
          </button>
        </div>
      </div>
    </section>
  );
}

function TranscriptFeed({ transcripts }) {
  const scrollRef = useRef(null);

  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [transcripts.length]);

  return (
    <section className="panel flex min-h-[320px] flex-col">
      <div className="flex items-center justify-between gap-2 border-b border-white/[0.06] px-4 py-3">
        <div>
          <p className="text-[9px] font-bold uppercase tracking-[0.2em] text-zinc-600">
            Live transcript
          </p>
          <h3 className="text-sm font-semibold text-zinc-200">Voice evidence feed</h3>
        </div>
        <span className="chip">{transcripts.length} lines</span>
      </div>

      <div
        ref={scrollRef}
        className="scroll-slim max-h-[360px] min-h-[250px] flex-1 space-y-2 overflow-y-auto px-3 py-3"
      >
        {transcripts.length === 0 ? (
          <div className="flex h-full min-h-[220px] flex-col items-center justify-center px-6 text-center">
            <span className="flex h-10 w-10 items-center justify-center rounded-full border border-white/[0.06] bg-white/[0.02] text-zinc-600">
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                className="h-4 w-4"
                aria-hidden="true"
              >
                <path d="M12 3v10m0 0a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v4a3 3 0 0 0 3 3Zm-7-3a7 7 0 0 0 14 0M12 17v4" strokeLinecap="round" />
              </svg>
            </span>
            <p className="mt-3 text-xs font-medium text-zinc-500">No speech captured yet</p>
            <p className="mt-1 max-w-[220px] text-[10px] leading-relaxed text-zinc-700">
              Transcriptions appear here in real time once the guard detects an SOS.
            </p>
          </div>
        ) : (
          transcripts.map((entry) => (
            <article
              key={entry.id}
              className="rounded-xl border border-white/[0.05] bg-black/25 px-3 py-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <time className="text-[9px] font-semibold tabular-nums tracking-wide text-zinc-600">
                  {formatClock(entry.timestamp)}
                </time>
                {entry.secretPhraseMatch ? (
                  <span className="rounded-full border border-red-500/20 bg-red-500/10 px-2 py-0.5 text-[8px] font-bold uppercase tracking-[0.12em] text-red-300">
                    Secret match
                  </span>
                ) : (
                  <span className="text-[8px] font-semibold uppercase tracking-[0.14em] text-zinc-700">
                    hi-IN
                  </span>
                )}
              </div>
              <p className="mt-1.5 text-[13px] leading-relaxed text-zinc-200">
                {transcriptSegments(entry.text).map((part, index) =>
                  part.danger ? (
                    <mark
                      key={`${entry.id}-${index}`}
                      className="mx-0.5 inline rounded-md bg-red-500/15 px-1.5 py-0.5 font-semibold text-red-300"
                    >
                      {part.text}
                    </mark>
                  ) : (
                    <span key={`${entry.id}-${index}`}>{part.text}</span>
                  )
                )}
              </p>
            </article>
          ))
        )}
      </div>
    </section>
  );
}

function AudioVault({ chunks }) {
  const ordered = [...chunks].reverse();

  return (
    <section className="panel flex min-h-[260px] flex-col">
      <div className="flex items-center justify-between gap-2 border-b border-white/[0.06] px-4 py-3">
        <div>
          <p className="text-[9px] font-bold uppercase tracking-[0.2em] text-zinc-600">
            Evidence vault
          </p>
          <h3 className="text-sm font-semibold text-zinc-200">3-second audio clips</h3>
        </div>
        <span className="chip">{chunks.length} clips</span>
      </div>

      <div className="scroll-slim max-h-[320px] min-h-[190px] flex-1 space-y-2 overflow-y-auto px-3 py-3">
        {ordered.length === 0 ? (
          <div className="flex h-full min-h-[170px] flex-col items-center justify-center px-6 text-center">
            <span className="flex h-10 w-10 items-center justify-center rounded-full border border-white/[0.06] bg-white/[0.02] text-zinc-600">
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                className="h-4 w-4"
                aria-hidden="true"
              >
                <path d="M9 18V6l10-2v12M9 18a3 3 0 1 1-3-3h3Zm10-2a3 3 0 1 1-3-3h3Z" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </span>
            <p className="mt-3 text-xs font-medium text-zinc-500">Vault is empty</p>
            <p className="mt-1 max-w-[220px] text-[10px] leading-relaxed text-zinc-700">
              Every 3-second recording from the guard phone lands here, ready to play.
            </p>
          </div>
        ) : (
          ordered.map((chunk, index) => {
            const src = audioSource(chunk);
            return (
              <article
                key={chunk.id}
                className="rounded-xl border border-white/[0.05] bg-black/25 px-3 py-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-zinc-400">
                    Clip {String(ordered.length - index).padStart(2, '0')}
                  </p>
                  <span className="text-[9px] font-medium tabular-nums text-zinc-600">
                    {formatClock(chunk.timestamp)}
                  </span>
                </div>
                {src ? (
                  <audio
                    controls
                    preload="none"
                    src={src}
                    className="audio-player mt-2"
                    aria-label={`Audio evidence clip recorded at ${formatClock(chunk.timestamp)}`}
                  />
                ) : (
                  <p className="mt-2 text-[10px] text-zinc-600">Audio unavailable for this packet.</p>
                )}
                <div className="mt-1 flex items-center justify-between text-[9px] text-zinc-700">
                  <span>{chunk.mimeType || 'audio/webm'}</span>
                  <span>
                    {typeof chunk.size === 'number'
                      ? `${Math.max(1, Math.round(chunk.size / 1024))} KB`
                      : '3s capture'}
                  </span>
                </div>
              </article>
            );
          })
        )}
      </div>
    </section>
  );
}

function DispatchLog({ logs }) {
  return (
    <section className="panel flex min-h-[240px] flex-col">
      <div className="flex items-center justify-between gap-2 border-b border-white/[0.06] px-4 py-3">
        <div>
          <p className="text-[9px] font-bold uppercase tracking-[0.2em] text-zinc-600">
            Emergency dispatch
          </p>
          <h3 className="text-sm font-semibold text-zinc-200">SMS / WhatsApp alert log</h3>
        </div>
        <span className="chip border-amber-500/20 text-amber-300">Simulated</span>
      </div>

      <div className="scroll-slim max-h-[300px] flex-1 space-y-2 overflow-y-auto px-3 py-3">
        {logs.length === 0 ? (
          <div className="flex h-full min-h-[150px] flex-col items-center justify-center px-6 text-center">
            <p className="text-xs font-medium text-zinc-500">No dispatch yet</p>
            <p className="mt-1 max-w-[230px] text-[10px] leading-relaxed text-zinc-700">
              On SOS, VoxShield simulates an instant SMS and WhatsApp alert to the emergency contact
              with a live tracking link.
            </p>
          </div>
        ) : (
          [...logs].reverse().map((log) => (
            <article
              key={log.id}
              className="rounded-xl border border-amber-500/10 bg-black/25 px-3 py-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <span className="rounded-full border border-emerald-500/20 bg-emerald-500/10 px-2 py-0.5 text-[8px] font-bold uppercase tracking-[0.1em] text-emerald-300">
                    {log.channel || 'SMS/WhatsApp'}
                  </span>
                  <span className="rounded-full border border-amber-500/15 bg-amber-500/[0.06] px-2 py-0.5 text-[8px] font-bold uppercase tracking-[0.1em] text-amber-300">
                    {log.status || 'SIMULATED'}
                  </span>
                </div>
                <time className="text-[9px] tabular-nums text-zinc-600">
                  {formatDateTime(log.sentAt)}
                </time>
              </div>

              <div className="mt-2 space-y-0.5 text-[10px] text-zinc-500">
                <p>
                  <span className="text-zinc-600">To:</span> {log.to || 'Not configured'}
                </p>
                <p>
                  <span className="text-zinc-600">From:</span> {log.from || 'VoxShield'}
                </p>
              </div>

              <p className="mt-2 rounded-lg border border-white/[0.04] bg-white/[0.02] px-2.5 py-2 text-[11px] leading-relaxed text-zinc-300">
                {log.message}
              </p>

              {log.trackingUrl ? (
                <a
                  href={log.trackingUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-2 inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-400 underline-offset-2 hover:underline"
                >
                  Open live tracking link
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    className="h-3 w-3"
                    aria-hidden="true"
                  >
                    <path d="M7 17 17 7M8 7h9v9" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </a>
              ) : null}
            </article>
          ))
        )}
      </div>
    </section>
  );
}

function DashboardPage({ session, connected, visible, trackMode }) {
  const [beepOn, setBeepOn] = useState(false);
  const previousStatusRef = useRef(null);

  const status = session?.status || 'SAFE';
  const locations = session?.locations || [];
  const transcripts = session?.transcripts || [];
  const audioChunks = session?.audioChunks || [];
  const smsLogs = session?.smsLogs || [];
  const lastLocation = locations[locations.length - 1];

  useEffect(() => {
    if (status === 'SOS' && previousStatusRef.current !== 'SOS' && beepOn) {
      playAlertBeep();
    }
    previousStatusRef.current = status;
  }, [status, beepOn]);

  const toggleBeep = () => {
    if (!beepOn) {
      const context = ensureAlertContext();
      if (context && typeof context.resume === 'function') context.resume().catch(() => {});
    }
    setBeepOn((current) => !current);
  };

  return (
    <div className="mx-auto w-full max-w-7xl px-4 pb-14 pt-6 sm:px-6 sm:pt-8">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-[0.24em] text-emerald-400">
            {trackMode ? 'Live tracking link' : 'Guardian Dashboard · /dashboard'}
          </p>
          <h2 className="mt-1.5 text-2xl font-bold tracking-tight text-zinc-50">
            {trackMode ? 'Shared evidence view' : 'Command center'}
          </h2>
          <p className="mt-1 text-xs text-zinc-500">
            {trackMode
              ? 'A read-in link shared with the emergency contact. Live evidence updates automatically.'
              : 'One screen for the SOS state, moving GPS, transcripts, audio evidence, and dispatch.'}
          </p>
        </div>
        <span className="chip">
          <span className="live-dot bg-emerald-400 text-emerald-400" />
          {connected ? 'Socket link live' : 'Socket reconnecting'}
        </span>
      </div>

      <StatusBanner
        session={session}
        status={status}
        connected={connected}
        beepOn={beepOn}
        onToggleBeep={toggleBeep}
      />

      <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatCard
          label="Transcripts"
          value={String(transcripts.length).padStart(2, '0')}
          accent={status === 'SOS' ? 'text-red-300' : 'text-emerald-300'}
          hint="hi-IN voice lines"
        />
        <StatCard
          label="GPS points"
          value={String(locations.length).padStart(2, '0')}
          accent={status === 'SOS' ? 'text-red-300' : 'text-emerald-300'}
          hint={lastLocation ? `${lastLocation.lat.toFixed(4)}, ${lastLocation.lng.toFixed(4)}` : 'Awaiting fix'}
        />
        <StatCard
          label="Audio clips"
          value={String(audioChunks.length).padStart(2, '0')}
          accent="text-zinc-100"
          hint="3-second captures"
        />
        <StatCard
          label="Dispatches"
          value={String(smsLogs.length).padStart(2, '0')}
          accent="text-amber-300"
          hint="Simulated SMS/WhatsApp"
        />
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-[1.35fr_1fr]">
        <div className="space-y-4">
          <section className="panel overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] px-4 py-3">
              <div>
                <p className="text-[9px] font-bold uppercase tracking-[0.2em] text-zinc-600">
                  Live GPS trail
                </p>
                <h3 className="text-sm font-semibold text-zinc-200">Movement on the ground</h3>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="chip">{locations.length} fixes</span>
                <span className="chip text-emerald-400">OpenStreetMap</span>
              </div>
            </div>

            <DashboardMap locations={locations} visible={visible} />

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] px-4 py-2.5 text-[10px] text-zinc-600">
              <span>
                {lastLocation
                  ? `Last fix ${formatClock(lastLocation.timestamp)} · ${lastLocation.lat.toFixed(
                      5
                    )}, ${lastLocation.lng.toFixed(5)}`
                  : 'Awaiting guard GPS — demo route shown for reference.'}
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                {lastLocation ? 'Live marker' : 'Demo route'}
              </span>
            </div>
          </section>

          <TranscriptFeed transcripts={transcripts} />
        </div>

        <div className="space-y-4">
          <AudioVault chunks={audioChunks} />
          <DispatchLog logs={smsLogs} />
        </div>
      </div>

      <p className="mt-6 text-center text-[10px] leading-relaxed text-zinc-700">
        Prototype simulation. No real SMS, WhatsApp, or emergency service is contacted. Evidence is
        held in the unified VoxShield server memory.
      </p>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* App shell                                                                  */
/* -------------------------------------------------------------------------- */

function App() {
  const { session, connected, deviceEvent } = useVoxShieldState();
  const [path, navigate] = useRoute();
  const [dashboardMounted, setDashboardMounted] = useState(false);
  const [demoVersion, setDemoVersion] = useState(0);

  const handleDemoReset = useCallback(() => {
    requestDemoReset();
    setDemoVersion((current) => current + 1);
    navigate('/guard');
  }, [navigate]);

  const route = useMemo(() => {
    if (!path || path === '/') return '/guard';
    return path.replace(/\/+$/, '') || '/guard';
  }, [path]);

  const isGuardRoute = route === '/guard';
  const isDashboardRoute = route === '/dashboard' || route.startsWith('/track/');

  useEffect(() => {
    if (!isGuardRoute && !isDashboardRoute) {
      navigate('/guard', { replace: true });
    }
  }, [isDashboardRoute, isGuardRoute, navigate]);

  useEffect(() => {
    if (isDashboardRoute) setDashboardMounted(true);
  }, [isDashboardRoute]);

  return (
    <div className="flex min-h-screen flex-col">
      <Header
        route={isDashboardRoute ? route : '/guard'}
        onNavigate={navigate}
        session={session}
        connected={connected}
        onReset={handleDemoReset}
      />

      <main className="flex-1">
        <div className={isGuardRoute ? 'block' : 'hidden'}>
          <GuardPage key={`guard-${demoVersion}`} onNavigate={navigate} />
        </div>

        {dashboardMounted ? (
          <div className={isDashboardRoute ? 'block' : 'hidden'}>
            <DashboardPage
              key={`dashboard-${demoVersion}`}
              session={session}
              connected={connected}
              deviceEvent={deviceEvent}
              visible={isDashboardRoute}
              trackMode={route.startsWith('/track/')}
            />
          </div>
        ) : null}
      </main>

      <footer className="border-t border-white/[0.04] px-4 py-5 text-center text-[10px] leading-relaxed text-zinc-700">
        VoxShield · zero-touch voice emergency prototype · simulated dispatch · data stays on this
        server
      </footer>
    </div>
  );
}

export default App;