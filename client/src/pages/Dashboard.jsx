import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  KeyRound,
  MapPin,
  Mic,
  Radio,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  User,
  Volume2,
  Wifi,
  WifiOff
} from 'lucide-react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { socket } from '../utils/socket.js';

const INITIAL_SESSION = {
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

function formatTimestamp(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleTimeString([], { hour12: false });
}

function isValidLocation(location) {
  return Boolean(
    location &&
      typeof location.lat === 'number' &&
      typeof location.lng === 'number' &&
      Number.isFinite(location.lat) &&
      Number.isFinite(location.lng)
  );
}

function buildPopup(location) {
  const accuracy =
    typeof location.accuracy === 'number' && Number.isFinite(location.accuracy)
      ? `±${Math.round(location.accuracy)} m`
      : 'not reported';

  return `
    <div class="vs-popup">
      <p class="vs-popup__label">Victim GPS fix</p>
      <p class="vs-popup__coords">${Number(location.lat).toFixed(5)}, ${Number(
        location.lng
      ).toFixed(5)}</p>
      <p class="vs-popup__meta">Accuracy ${accuracy}</p>
      <p class="vs-popup__meta">${formatTimestamp(location.timestamp)}</p>
    </div>
  `;
}

function renderHighlighted(text, keywords) {
  const active = Array.from(new Set((keywords || []).filter(Boolean))).sort(
    (left, right) => right.length - left.length
  );

  if (active.length === 0) return text;

  const pattern = active
    .map((keyword) => keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('|');
  const splitter = new RegExp(`(${pattern})`, 'gi');
  const lowered = active.map((keyword) => keyword.toLowerCase());

  return String(text)
    .split(splitter)
    .map((part, index) => {
      if (lowered.includes(part.toLowerCase())) {
        return (
          <mark
            key={`${part}-${index}`}
            className="mx-0.5 rounded-md bg-red-500/15 px-1.5 py-0.5 font-semibold text-red-300 ring-1 ring-inset ring-red-500/30"
          >
            {part}
          </mark>
        );
      }
      return <span key={`${part}-${index}`}>{part}</span>;
    });
}

function Dashboard({ navigate }) {
  const [session, setSession] = useState(INITIAL_SESSION);
  const [connected, setConnected] = useState(socket.connected);
  const [mapReady, setMapReady] = useState(false);

  const mapContainerRef = useRef(null);
  const mapRef = useRef(null);
  const markerRef = useRef(null);
  const polylineRef = useRef(null);
  const hasFlownRef = useRef(false);
  const transcriptScrollRef = useRef(null);

  const applySession = useCallback((next) => {
    if (!next || typeof next !== 'object') return;
    setSession({
      ...INITIAL_SESSION,
      ...next,
      locationHistory: Array.isArray(next.locationHistory) ? next.locationHistory : [],
      transcripts: Array.isArray(next.transcripts) ? next.transcripts : [],
      audioClips: Array.isArray(next.audioClips) ? next.audioClips : []
    });
  }, []);

  useEffect(() => {
    const handleState = (next) => applySession(next);
    const handleLocation = (payload) => {
      if (!payload) return;
      setSession((previous) => ({
        ...previous,
        currentLocation: payload.currentLocation || previous.currentLocation,
        locationHistory: Array.isArray(payload.locationHistory)
          ? payload.locationHistory
          : previous.locationHistory
      }));
    };
    const handleConnect = () => {
      setConnected(true);
      socket.emit('request-sync');
    };
    const handleDisconnect = () => setConnected(false);

    socket.on('sync-state', handleState);
    socket.on('sos-alert', handleState);
    socket.on('new-evidence', handleState);
    socket.on('location-updated', handleLocation);
    socket.on('connect', handleConnect);
    socket.on('disconnect', handleDisconnect);

    setConnected(socket.connected);
    socket.emit('request-sync');

    return () => {
      socket.off('sync-state', handleState);
      socket.off('sos-alert', handleState);
      socket.off('new-evidence', handleState);
      socket.off('location-updated', handleLocation);
      socket.off('connect', handleConnect);
      socket.off('disconnect', handleDisconnect);
    };
  }, [applySession]);

  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return undefined;

    const map = L.map(mapContainerRef.current, {
      center: [22, 78],
      zoom: 4,
      zoomControl: true,
      attributionControl: true,
      worldCopyJump: true
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
    }).addTo(map);

    mapRef.current = map;
    setMapReady(true);

    const invalidate = () => map.invalidateSize();
    const resizeObserver =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => map.invalidateSize())
        : null;

    if (resizeObserver && mapContainerRef.current) {
      resizeObserver.observe(mapContainerRef.current);
    }
    window.addEventListener('resize', invalidate);
    const timer = setTimeout(invalidate, 180);

    return () => {
      clearTimeout(timer);
      window.removeEventListener('resize', invalidate);
      if (resizeObserver) resizeObserver.disconnect();
      map.remove();
      mapRef.current = null;
      markerRef.current = null;
      polylineRef.current = null;
      hasFlownRef.current = false;
      setMapReady(false);
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    const current = session.currentLocation;

    if (!isValidLocation(current)) {
      if (markerRef.current) {
        map.removeLayer(markerRef.current);
        markerRef.current = null;
      }
      if (polylineRef.current) {
        map.removeLayer(polylineRef.current);
        polylineRef.current = null;
      }
      hasFlownRef.current = false;
      return;
    }

    const danger =
      session.status === 'SOS_ACTIVE' || session.status === 'DISCONNECTED_LOCKED';
    const latlng = [current.lat, current.lng];
    const icon = L.divIcon({
      className: 'vs-marker-wrapper',
      html: `<span class="vs-marker ${danger ? 'vs-marker--danger' : 'vs-marker--safe'}"></span>`,
      iconSize: [16, 16],
      iconAnchor: [8, 8],
      popupAnchor: [0, -10]
    });

    if (!markerRef.current) {
      markerRef.current = L.marker(latlng, { icon, keyboard: false, riseOnHover: true }).addTo(
        map
      );
      markerRef.current.bindPopup(buildPopup(current));
      markerRef.current.openPopup();
    } else {
      markerRef.current.setIcon(icon);
      markerRef.current.setLatLng(latlng);
      markerRef.current.setPopupContent(buildPopup(current));
    }

    if (!hasFlownRef.current) {
      map.flyTo(latlng, 16, { animate: true, duration: 1.1 });
      hasFlownRef.current = true;
    } else {
      map.panTo(latlng, { animate: true, duration: 0.6 });
    }

    const points = (Array.isArray(session.locationHistory) ? session.locationHistory : [])
      .filter(isValidLocation)
      .map((point) => [point.lat, point.lng]);

    const lastPoint = points[points.length - 1];
    if (!lastPoint || lastPoint[0] !== current.lat || lastPoint[1] !== current.lng) {
      points.push([current.lat, current.lng]);
    }

    if (!polylineRef.current) {
      polylineRef.current = L.polyline(points, {
        color: '#EF4444',
        weight: 4,
        opacity: 0.85,
        lineJoin: 'round',
        lineCap: 'round'
      }).addTo(map);
    } else {
      polylineRef.current.setLatLngs(points);
    }
  }, [mapReady, session.currentLocation, session.locationHistory, session.status]);

  useEffect(() => {
    const node = transcriptScrollRef.current;
    if (!node) return;
    node.scrollTo({ top: node.scrollHeight, behavior: 'smooth' });
  }, [session.transcripts.length]);

  const handleResetSession = () => {
    socket.emit('reset-session');
  };

  const status = session.status;
  const isSos = status === 'SOS_ACTIVE';
  const isLocked = status === 'DISCONNECTED_LOCKED';
  const hasGps = isValidLocation(session.currentLocation);

  const statusTheme = isSos
    ? {
        panel: 'border-red-500/25 bg-red-950/25 shadow-alert',
        icon: 'bg-red-500/10 text-red-400 ring-red-500/30',
        label: 'text-red-300',
        title: 'CRITICAL SOS TRIGGERED — LIVE EVIDENCE STREAMING',
        detail: session.triggerReason || 'Voice distress trigger received.',
        badge: 'CRITICAL'
      }
    : isLocked
      ? {
          panel: 'border-amber-400/25 bg-amber-950/20 shadow-lg shadow-amber-950/20',
          icon: 'bg-amber-400/10 text-amber-400 ring-amber-400/30',
          label: 'text-amber-300',
          title: 'DEVICE DISCONNECTED — EVIDENCE LOCKED IN SERVER VAULT',
          detail:
            'The victim device went offline. GPS history, transcripts and audio clips remain available.',
          badge: 'LOCKED'
        }
      : {
          panel: 'border-emerald-400/20 bg-emerald-950/10 shadow-safe',
          icon: 'bg-emerald-500/10 text-emerald-400 ring-emerald-400/25',
          label: 'text-emerald-300',
          title: 'SAFE — PASSIVE GUARD ACTIVE',
          detail: session.deviceConnected
            ? 'Listening silently for the secret phrase or a distress signal.'
            : 'Waiting for a victim device to arm Guard Mode on /guard.',
          badge: 'SAFE'
        };

  return (
    <div className="min-h-screen">
      <header className="border-b border-white/[0.05] bg-night/70 backdrop-blur">
        <div className="mx-auto flex w-full max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-6">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => navigate('/')}
              className="inline-flex items-center gap-2 text-xs font-semibold text-zinc-500 transition hover:text-white"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Home
            </button>
            <span className="h-4 w-px bg-white/10" />
            <div className="flex items-center gap-2.5">
              <span className="grid h-8 w-8 place-items-center rounded-lg bg-emerald-500/15 ring-1 ring-emerald-400/25">
                <Radio className="h-4 w-4 text-emerald-400" />
              </span>
              <div>
                <p className="text-sm font-bold tracking-tight text-white">Guardian Command Center</p>
                <p className="text-[9px] uppercase tracking-[0.2em] text-zinc-600">
                  VoxShield · /dashboard
                </p>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span
              className={[
                'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.12em]',
                connected
                  ? 'border-emerald-400/20 bg-emerald-400/[0.06] text-emerald-300'
                  : 'border-amber-400/20 bg-amber-400/[0.06] text-amber-300'
              ].join(' ')}
            >
              {connected ? <Wifi className="h-3 w-3" /> : <WifiOff className="h-3 w-3" />}
              {connected ? 'Realtime online' : 'Reconnecting'}
            </span>
            <button
              type="button"
              onClick={() => navigate('/guard')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.03] px-2.5 py-1.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-zinc-400 transition hover:bg-white/[0.07] hover:text-white"
            >
              <Mic className="h-3 w-3" />
              Victim guard
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 sm:py-8">
        <section
          className={[
            'relative overflow-hidden rounded-2xl border p-5 sm:p-6',
            statusTheme.panel,
            isSos ? 'sos-flash' : ''
          ].join(' ')}
        >
          <div className="flex flex-wrap items-start justify-between gap-5">
            <div className="flex min-w-0 items-start gap-3.5">
              <span
                className={`grid h-12 w-12 shrink-0 place-items-center rounded-2xl ring-1 ${statusTheme.icon}`}
              >
                {isLocked ? (
                  <AlertTriangle className="h-6 w-6" />
                ) : isSos ? (
                  <ShieldAlert className="h-6 w-6" />
                ) : (
                  <ShieldCheck className="h-6 w-6" />
                )}
              </span>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.18em] ${statusTheme.label}`}
                  >
                    <span
                      className={[
                        'h-1.5 w-1.5 rounded-full',
                        isSos
                          ? 'bg-red-400 animate-pulse'
                          : isLocked
                            ? 'bg-amber-400'
                            : 'bg-emerald-400'
                      ].join(' ')}
                    />
                    {statusTheme.badge}
                  </span>
                  {session.triggeredAt ? (
                    <span className="text-[10px] text-zinc-500">
                      Triggered at {formatTimestamp(session.triggeredAt)}
                    </span>
                  ) : null}
                </div>
                <h1 className="mt-1.5 text-lg font-bold leading-snug tracking-tight text-white sm:text-xl">
                  {statusTheme.title}
                </h1>
                <p className="mt-1.5 max-w-2xl text-xs leading-relaxed text-zinc-400">
                  {statusTheme.detail}
                </p>
              </div>
            </div>

            <div className="grid w-full grid-cols-2 gap-2 sm:w-auto sm:grid-cols-4">
              <div className="stat-tile min-w-[120px]">
                <p className="flex items-center gap-1 text-[8px] font-semibold uppercase tracking-[0.16em] text-zinc-500">
                  <User className="h-2.5 w-2.5" />
                  Victim contact
                </p>
                <p className="mt-1 truncate text-xs font-semibold text-zinc-200">
                  {session.contactName || 'Not armed'}
                </p>
              </div>
              <div className="stat-tile min-w-[140px]">
                <p className="flex items-center gap-1 text-[8px] font-semibold uppercase tracking-[0.16em] text-zinc-500">
                  <KeyRound className="h-2.5 w-2.5" />
                  Secret phrase
                </p>
                <p className="mt-1 truncate font-mono text-[11px] font-semibold text-zinc-200">
                  {session.secretPhrase || '—'}
                </p>
              </div>
              <div className="stat-tile min-w-[100px]">
                <p className="flex items-center gap-1 text-[8px] font-semibold uppercase tracking-[0.16em] text-zinc-500">
                  <Volume2 className="h-2.5 w-2.5" />
                  Audio clips
                </p>
                <p className="mt-1 text-sm font-bold text-white">{session.audioClips.length}</p>
              </div>
              <div className="stat-tile flex min-w-[100px] items-center justify-center p-2">
                <button
                  type="button"
                  onClick={handleResetSession}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-[10px] font-bold uppercase tracking-[0.12em] text-zinc-400 transition hover:bg-white/[0.06] hover:text-white"
                >
                  <RotateCcw className="h-3 w-3" />
                  Reset Session
                </button>
              </div>
            </div>
          </div>
        </section>

        <div className="mt-5 grid gap-5 xl:grid-cols-[minmax(0,1.45fr)_minmax(340px,0.85fr)]">
          <div className="space-y-5">
            <section className="panel overflow-hidden">
              <div className="flex items-center justify-between border-b border-white/[0.05] px-4 py-3">
                <div className="flex items-center gap-2">
                  <MapPin className="h-4 w-4 text-emerald-400" />
                  <h2 className="text-[10px] font-bold uppercase tracking-[0.18em] text-zinc-400">
                    Live victim map
                  </h2>
                </div>
                <span className="font-mono text-[10px] text-zinc-500">
                  {session.locationHistory.length} GPS points
                </span>
              </div>

              <div className="relative h-[380px] sm:h-[480px]">
                <div ref={mapContainerRef} className="absolute inset-0" />

                {!hasGps ? (
                  <div className="pointer-events-none absolute inset-0 z-[1100] flex flex-col items-center justify-center bg-night/75 px-6 text-center backdrop-blur-[2px]">
                    <span className="grid h-12 w-12 place-items-center rounded-2xl bg-white/[0.04] ring-1 ring-white/10">
                      <MapPin className="h-6 w-6 text-zinc-600" />
                    </span>
                    <p className="mt-4 max-w-md text-sm font-semibold text-zinc-300">
                      Waiting for Victim Device GPS Lock...
                    </p>
                    <p className="mt-1.5 max-w-md text-[11px] leading-relaxed text-zinc-500">
                      Open /guard on mobile or browser and allow Location.
                    </p>
                  </div>
                ) : null}
              </div>
            </section>

            <section className="grid gap-3 sm:grid-cols-3">
              <div className="panel-soft p-4">
                <div className="flex items-center justify-between">
                  <p className="text-[9px] font-semibold uppercase tracking-[0.16em] text-zinc-500">
                    GPS trail
                  </p>
                  <MapPin className="h-3.5 w-3.5 text-zinc-600" />
                </div>
                <p className="mt-2 text-2xl font-bold tracking-tight text-white">
                  {session.locationHistory.length}
                </p>
                <p className="mt-0.5 text-[10px] text-zinc-600">fixes retained in memory</p>
              </div>
              <div className="panel-soft p-4">
                <div className="flex items-center justify-between">
                  <p className="text-[9px] font-semibold uppercase tracking-[0.16em] text-zinc-500">
                    Transcripts
                  </p>
                  <Activity className="h-3.5 w-3.5 text-zinc-600" />
                </div>
                <p className="mt-2 text-2xl font-bold tracking-tight text-white">
                  {session.transcripts.length}
                </p>
                <p className="mt-0.5 text-[10px] text-zinc-600">
                  {session.transcripts.filter((item) => item.isDanger).length} danger-flagged
                </p>
              </div>
              <div className="panel-soft p-4">
                <div className="flex items-center justify-between">
                  <p className="text-[9px] font-semibold uppercase tracking-[0.16em] text-zinc-500">
                    Audio evidence
                  </p>
                  <Volume2 className="h-3.5 w-3.5 text-zinc-600" />
                </div>
                <p className="mt-2 text-2xl font-bold tracking-tight text-white">
                  {session.audioClips.length}
                </p>
                <p className="mt-0.5 text-[10px] text-zinc-600">3-second Base64 clips</p>
              </div>
            </section>
          </div>

          <div className="space-y-5">
            <section className="panel flex h-[380px] flex-col overflow-hidden sm:h-[420px]">
              <div className="flex items-center justify-between border-b border-white/[0.05] px-4 py-3">
                <div className="flex items-center gap-2">
                  <Activity className="h-4 w-4 text-emerald-400" />
                  <h2 className="text-[10px] font-bold uppercase tracking-[0.18em] text-zinc-400">
                    Live Hinglish transcript
                  </h2>
                </div>
                <span className="font-mono text-[10px] text-zinc-500">
                  {session.transcripts.length}
                </span>
              </div>

              <div
                ref={transcriptScrollRef}
                className="scroll-slim flex-1 space-y-2.5 overflow-y-auto px-3.5 py-3"
              >
                {session.transcripts.length === 0 ? (
                  <div className="flex h-full flex-col items-center justify-center px-6 text-center">
                    <Activity className="h-6 w-6 text-zinc-700" />
                    <p className="mt-2 text-xs font-medium text-zinc-500">No speech captured yet.</p>
                    <p className="mt-1 text-[10px] leading-relaxed text-zinc-600">
                      Transcripts appear here every 3 seconds after the SOS stream starts.
                    </p>
                  </div>
                ) : (
                  session.transcripts.map((entry, index) => (
                    <article
                      key={entry.id || index}
                      className="rounded-xl border border-white/[0.06] bg-black/20 px-3 py-2.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[9px] text-zinc-600">
                          {formatTimestamp(entry.timestamp)}
                        </span>
                        {entry.isDanger ? (
                          <span className="rounded-full bg-red-500/10 px-1.5 py-0.5 text-[8px] font-bold uppercase tracking-[0.14em] text-red-300 ring-1 ring-inset ring-red-500/25">
                            Danger
                          </span>
                        ) : null}
                      </div>
                      <p className="mt-1.5 text-xs leading-relaxed text-zinc-200">
                        {renderHighlighted(entry.text, entry.matchedKeywords)}
                      </p>
                      {entry.matchedKeywords && entry.matchedKeywords.length > 0 ? (
                        <p className="mt-1 text-[9px] text-red-400/70">
                          Matched: {entry.matchedKeywords.join(', ')}
                        </p>
                      ) : null}
                    </article>
                  ))
                )}
              </div>
            </section>

            <section className="panel flex h-[360px] flex-col overflow-hidden">
              <div className="flex items-center justify-between border-b border-white/[0.05] px-4 py-3">
                <div className="flex items-center gap-2">
                  <Volume2 className="h-4 w-4 text-red-400" />
                  <h2 className="text-[10px] font-bold uppercase tracking-[0.18em] text-zinc-400">
                    Audio evidence vault
                  </h2>
                </div>
                <span className="font-mono text-[10px] text-zinc-500">
                  {session.audioClips.length} clips
                </span>
              </div>

              <div className="audio-vault scroll-slim flex-1 space-y-2.5 overflow-y-auto px-3.5 py-3">
                {session.audioClips.length === 0 ? (
                  <div className="flex h-full flex-col items-center justify-center px-6 text-center">
                    <Volume2 className="h-6 w-6 text-zinc-700" />
                    <p className="mt-2 text-xs font-medium text-zinc-500">
                      No audio evidence yet.
                    </p>
                    <p className="mt-1 text-[10px] leading-relaxed text-zinc-600">
                      Real 3-second MediaRecorder clips are stored here as Base64 data URLs.
                    </p>
                  </div>
                ) : (
                  session.audioClips.map((clip, index) => (
                    <article
                      key={clip.id || index}
                      className="rounded-xl border border-white/[0.06] bg-black/20 px-3 py-2.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-zinc-300">
                          Clip #{index + 1}
                        </p>
                        <span className="font-mono text-[9px] text-zinc-600">
                          {formatTimestamp(clip.timestamp)}
                        </span>
                      </div>
                      <audio controls preload="none" src={clip.audioBase64} className="mt-2 w-full" />
                    </article>
                  ))
                )}
              </div>
            </section>
          </div>
        </div>

        <footer className="mt-8 border-t border-white/[0.05] pt-5 text-center text-[10px] leading-relaxed text-zinc-600">
          Evidence is held in server memory only. Reset Session clears GPS history, transcripts and
          audio clips for every connected guardian.
        </footer>
      </main>
    </div>
  );
}

export default Dashboard;