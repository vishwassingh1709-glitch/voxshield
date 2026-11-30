import { useCallback, useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  AlertTriangle,
  ExternalLink,
  Mail,
  MapPin,
  Mic,
  Navigation,
  Phone,
  RefreshCw,
  Route
} from 'lucide-react';
import Logo from '../components/Logo.jsx';
import GradientBackdrop from '../components/GradientBackdrop.jsx';
import { socket } from '../utils/socket.js';

function isValidPoint(point) {
  if (!point) return false;

  const { lat, lng } = point;
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    Math.abs(lat) <= 90 &&
    Math.abs(lng) <= 180 &&
    !(lat === 0 && lng === 0)
  );
}

function formatTriggerTime(value) {
  if (!value) return 'Unknown time';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Unknown time';
  return date.toLocaleString([], { dateStyle: 'medium', timeStyle: 'medium' });
}

function formatClipTime(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function EvidenceMap({ history, current }) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const markerRef = useRef(null);
  const trailRef = useRef(null);
  const fittedRef = useRef(false);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return undefined;

    const map = L.map(container, { zoomControl: true, attributionControl: true });
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors'
    }).addTo(map);

    map.setView([20.5937, 78.9629], 4);
    mapRef.current = map;
    trailRef.current = L.layerGroup().addTo(map);

    let observer;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => map.invalidateSize());
      observer.observe(container);
    }

    return () => {
      if (observer) observer.disconnect();
      markerRef.current = null;
      trailRef.current = null;
      mapRef.current = null;
      map.remove();
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const trail = trailRef.current;
    if (!map || !trail) return;

    const points = (Array.isArray(history) ? history : []).filter(isValidPoint);
    const focus = isValidPoint(current) ? current : points[points.length - 1];
    if (!focus) return;

    trail.clearLayers();

    if (points.length > 1) {
      const polyline = L.polyline(
        points.map((point) => [point.lat, point.lng]),
        { color: '#ffe9b0', weight: 3, opacity: 0.9, lineJoin: 'round' }
      ).addTo(trail);
      polyline.bringToBack();
    }

    points.forEach((point) => {
      const time = formatClipTime(point.timestamp);
      const accuracy =
        typeof point.accuracy === 'number' ? ` · ±${Math.round(point.accuracy)}m` : '';
      L.circleMarker([point.lat, point.lng], {
        radius: 4,
        color: '#ffffff',
        weight: 1.5,
        fillColor: '#ffb35c',
        fillOpacity: 0.95
      })
        .bindPopup(
          `<p class="vs-popup__label">Trail point</p><p class="vs-popup__coords">${point.lat.toFixed(5)}, ${point.lng.toFixed(5)}</p><p class="vs-popup__meta">${time}${accuracy}</p>`
        )
        .addTo(trail);
    });

    const markerIcon = L.divIcon({
      className: 'vs-marker-wrapper',
      html: '<span class="vs-marker"></span>',
      iconSize: [16, 16],
      iconAnchor: [8, 8]
    });

    let marker = markerRef.current;
    if (!marker) {
      marker = L.marker([focus.lat, focus.lng], { icon: markerIcon, zIndexOffset: 500 }).addTo(map);
      markerRef.current = marker;
    } else {
      marker.setLatLng([focus.lat, focus.lng]);
    }

    marker.bindPopup(
      `<p class="vs-popup__label">Live location</p><p class="vs-popup__coords">${focus.lat.toFixed(5)}, ${focus.lng.toFixed(5)}</p><p class="vs-popup__meta">${formatClipTime(focus.timestamp)}${typeof focus.accuracy === 'number' ? ` · ±${Math.round(focus.accuracy)}m` : ''}</p>`
    );

    if (!fittedRef.current) {
      fittedRef.current = true;
      const bounds = L.latLngBounds(points.length ? points.map((p) => [p.lat, p.lng]) : [[focus.lat, focus.lng]]);
      bounds.extend([focus.lat, focus.lng]);
      map.fitBounds(bounds.pad(0.4), { maxZoom: 17 });
    } else {
      map.panTo([focus.lat, focus.lng], { animate: true });
    }
  }, [history, current]);

  return <div ref={containerRef} className="h-[360px] w-full sm:h-[460px] lg:h-[560px]" />;
}

export default function ViewEvidence({ sessionId }) {
  const [session, setSession] = useState(null);
  const [status, setStatus] = useState('loading');
  const [connected, setConnected] = useState(socket.connected);
  const [lastUpdatedAt, setLastUpdatedAt] = useState(Date.now());
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const applySession = useCallback((next) => {
    if (!next) return;
    setSession(next);
    setStatus('ready');
    setLastUpdatedAt(Date.now());
  }, []);

  const load = useCallback(async () => {
    try {
      const response = await fetch(`/api/session/${encodeURIComponent(sessionId)}`, {
        headers: { Accept: 'application/json' }
      });

      if (response.ok) {
        const data = await response.json();
        applySession(data.session);
      } else if (response.status === 404) {
        setStatus((current) => (current === 'ready' ? current : 'missing'));
      }
    } catch (error) {
      setStatus((current) => (current === 'ready' ? current : 'missing'));
    }
  }, [applySession, sessionId]);

  useEffect(() => {
    let alive = true;

    const safeApply = (next) => {
      if (alive) applySession(next);
    };
    const safeLoad = () => {
      if (alive) void load();
    };
    const watch = () => {
      socket.emit('watch-session', { sessionId });
    };

    const onConnect = () => {
      if (!alive) return;
      setConnected(true);
      watch();
      safeLoad();
    };

    const onDisconnect = () => {
      if (alive) setConnected(false);
    };

    const onState = (next) => {
      if (next && next.sessionId === sessionId) safeApply(next);
    };

    const onUpdate = (next) => {
      if (next && next.sessionId === sessionId) safeApply(next);
    };

    const onVisible = () => {
      if (document.visibilityState === 'visible') safeLoad();
    };

    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    socket.on('session-state', onState);
    socket.on('session-updated', onUpdate);
    document.addEventListener('visibilitychange', onVisible);

    if (socket.connected) {
      setConnected(true);
      watch();
    }
    safeLoad();

    const poll = window.setInterval(safeLoad, 3000);

    return () => {
      alive = false;
      window.clearInterval(poll);
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
      socket.off('session-state', onState);
      socket.off('session-updated', onUpdate);
      document.removeEventListener('visibilitychange', onVisible);
      socket.emit('unwatch-session', { sessionId });
    };
  }, [applySession, load, sessionId]);

  if (status === 'loading') {
    return (
      <div className="relative min-h-[100dvh] overflow-x-hidden">
        <GradientBackdrop />
        <main className="relative z-10 mx-auto flex min-h-[100dvh] w-full max-w-4xl flex-col items-center justify-center px-5">
          <Logo />
          <p className="mt-8 animate-pulse text-xs font-semibold uppercase tracking-[0.24em] text-white/70">
            Opening live evidence…
          </p>
        </main>
      </div>
    );
  }

  if (status === 'missing' || !session) {
    return (
      <div className="relative min-h-[100dvh] overflow-x-hidden">
        <GradientBackdrop />
        <main className="relative z-10 mx-auto flex min-h-[100dvh] w-full max-w-md flex-col items-center justify-center px-5">
          <div className="glass-card w-full p-7 text-center">
            <Logo className="justify-center" />
            <p className="mt-6 font-display text-xl font-bold text-white">This live link is not active.</p>
            <p className="mt-2 text-xs leading-6 text-white/70">
              The session may have expired or the link is incomplete. Ask the sender for a fresh
              VoxShield alert link.
            </p>
            <button type="button" onClick={load} className="btn-pill btn-cta mt-5 w-full">
              <RefreshCw className="h-4 w-4" />
              Retry
            </button>
            <a href="/" className="btn-pill btn-glass mt-3 w-full">
              Open VoxShield
            </a>
          </div>
        </main>
      </div>
    );
  }

  const history = Array.isArray(session.locationHistory) ? session.locationHistory : [];
  const current = isValidPoint(session.currentLocation)
    ? session.currentLocation
    : [...history].reverse().find(isValidPoint) || null;
  const googleMapsUrl = current
    ? `https://www.google.com/maps?q=${current.lat},${current.lng}`
    : null;
  const triggerTime = formatTriggerTime(session.triggeredAt);
  const secondsAgo = Math.max(0, Math.round((now - lastUpdatedAt) / 1000));

  const clips = Array.isArray(session.audioClips) ? session.audioClips.slice() : [];
  const preSosClips = clips.filter((clip) => (clip.label || '').toLowerCase().includes('pre-sos'));
  const liveClips = clips.filter((clip) => !(clip.label || '').toLowerCase().includes('pre-sos'));
  const orderedClips = [...preSosClips, ...liveClips];

  return (
    <div className="relative min-h-[100dvh] overflow-x-hidden">
      <GradientBackdrop />

      <header className="relative z-20 mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-4 px-5 py-5 sm:px-8">
        <Logo />
        <div className="flex items-center gap-3">
          <span className="tag-chip">
            <span
              className={`h-2 w-2 rounded-full ${
                connected ? 'animate-pulse bg-emerald-300' : 'bg-amber-300'
              }`}
            />
            {connected ? 'Live socket' : 'Polling'}
          </span>
          <a href="/" className="nav-link">
            open VoxShield.
          </a>
        </div>
      </header>

      <main className="relative z-10 mx-auto w-full max-w-6xl px-5 pb-16 sm:px-8">
        <section className="glass-card border-red-200/30 bg-[#5a0f24]/45 p-5 shadow-alert sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <span className="mt-0.5 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-red-500/20 text-red-100 ring-1 ring-red-200/40 sos-flash">
                <AlertTriangle className="h-5 w-5" />
              </span>
              <div>
                <p className="text-[10px] font-bold uppercase tracking-[0.24em] text-red-100/90">
                  Emergency alert
                </p>
                <h1 className="mt-1 font-display text-2xl font-bold text-white sm:text-3xl">
                  Live voice &amp; location
                </h1>
                <p className="mt-1 text-xs text-red-100/75">Triggered {triggerTime}</p>
              </div>
            </div>
            <div className="text-right">
              <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-red-100/70">
                Help count
              </p>
              <p className="font-display text-3xl font-bold text-white">5 / 5</p>
            </div>
          </div>
        </section>

        <div className="mt-5 grid gap-5 lg:grid-cols-[1.15fr_0.85fr]">
          <section className="glass-card overflow-hidden p-4 sm:p-5">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-[10px] font-bold uppercase tracking-[0.24em] text-white/60">
                Live moving map
              </h2>
              {googleMapsUrl ? (
                <a
                  href={googleMapsUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-full border border-white/30 bg-white/10 px-3 py-2 text-[10px] font-bold uppercase tracking-[0.1em] text-white transition hover:bg-white/20"
                >
                  <ExternalLink className="h-3 w-3" />
                  Open in Google Maps
                </a>
              ) : null}
            </div>

            <div className="overflow-hidden rounded-2xl border border-white/20">
              {current || history.some(isValidPoint) ? (
                <EvidenceMap history={history} current={current} />
              ) : (
                <div className="flex h-[360px] flex-col items-center justify-center gap-3 px-6 text-center sm:h-[460px] lg:h-[560px]">
                  <span className="inline-flex h-12 w-12 items-center justify-center rounded-full bg-white/15 text-white">
                    <MapPin className="h-5 w-5" />
                  </span>
                  <p className="font-display text-base font-bold text-white">Waiting for live GPS</p>
                  <p className="max-w-xs text-xs leading-5 text-white/65">
                    The map appears the moment the guarded phone shares its first high-accuracy
                    coordinates.
                  </p>
                </div>
              )}
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-[11px] font-semibold text-white/75">
              <span className="inline-flex items-center gap-1.5">
                <MapPin className="h-3.5 w-3.5 text-amber-200" />
                {current ? `${current.lat.toFixed(5)}, ${current.lng.toFixed(5)}` : 'No fix yet'}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Navigation className="h-3.5 w-3.5 text-amber-200" />
                {typeof current?.accuracy === 'number'
                  ? `GPS accuracy ±${Math.round(current.accuracy)}m`
                  : 'Accuracy pending'}
              </span>
            </div>
          </section>

          <div className="space-y-5">
            <section className="glass-card p-5 sm:p-6">
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-[10px] font-bold uppercase tracking-[0.24em] text-white/60">
                  Live status
                </h2>
                <span className="text-[10px] font-bold uppercase tracking-[0.16em] text-white/55">
                  Updates every 3s
                </span>
              </div>

              <div className="mt-4 grid grid-cols-2 gap-3">
                <div className="rounded-2xl border border-white/15 bg-white/[0.07] px-3 py-3">
                  <p className="text-[9px] font-bold uppercase tracking-[0.16em] text-white/50">
                    Last updated
                  </p>
                  <p className="mt-1 font-display text-lg font-bold text-white">
                    {secondsAgo}s ago
                  </p>
                </div>
                <div className="rounded-2xl border border-white/15 bg-white/[0.07] px-3 py-3">
                  <p className="text-[9px] font-bold uppercase tracking-[0.16em] text-white/50">
                    Trail points
                  </p>
                  <p className="mt-1 font-display text-lg font-bold text-white">{history.length}</p>
                </div>
                <div className="rounded-2xl border border-white/15 bg-white/[0.07] px-3 py-3">
                  <p className="text-[9px] font-bold uppercase tracking-[0.16em] text-white/50">
                    GPS accuracy
                  </p>
                  <p className="mt-1 font-display text-lg font-bold text-white">
                    {typeof current?.accuracy === 'number' ? `±${Math.round(current.accuracy)}m` : '—'}
                  </p>
                </div>
                <div className="rounded-2xl border border-white/15 bg-white/[0.07] px-3 py-3">
                  <p className="text-[9px] font-bold uppercase tracking-[0.16em] text-white/50">
                    Audio clips
                  </p>
                  <p className="mt-1 font-display text-lg font-bold text-white">{clips.length}</p>
                </div>
              </div>

              <div className="mt-4 rounded-2xl border border-white/15 bg-white/[0.07] px-4 py-3">
                <p className="text-[9px] font-bold uppercase tracking-[0.18em] text-white/50">
                  Guardian
                </p>
                <p className="mt-1 inline-flex items-center gap-1.5 text-xs font-semibold text-white/85">
                  <Phone className="h-3.5 w-3.5 text-amber-200" />
                  {session.phone ? `+${session.phone}` : 'Not provided'}
                </p>
                <p className="mt-1 inline-flex items-center gap-1.5 break-all text-xs font-medium text-white/70">
                  <Mail className="h-3.5 w-3.5 text-amber-200" />
                  {session.parentEmail || 'No email on file'}
                </p>
              </div>

              {googleMapsUrl ? (
                <a
                  href={googleMapsUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="btn-pill btn-cta mt-4 w-full"
                >
                  <ExternalLink className="h-4 w-4" />
                  Open in Google Maps
                </a>
              ) : null}
            </section>

            <section className="glass-card p-5 sm:p-6">
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-[10px] font-bold uppercase tracking-[0.24em] text-white/60">
                  Voice evidence timeline
                </h2>
                <span className="tag-chip">
                  <Mic className="h-3 w-3" />
                  {clips.length} clips
                </span>
              </div>

              {orderedClips.length === 0 ? (
                <div className="mt-4 flex flex-col items-center rounded-2xl border border-white/15 bg-white/[0.06] px-4 py-8 text-center">
                  <span className="inline-flex h-11 w-11 items-center justify-center rounded-full bg-white/15 text-white">
                    <Mic className="h-5 w-5" />
                  </span>
                  <p className="mt-3 font-display text-sm font-bold text-white">
                    Waiting for the first clip
                  </p>
                  <p className="mt-1 text-[11px] leading-5 text-white/60">
                    The pre-SOS 5-second clip and every live clip appear here as they arrive.
                  </p>
                </div>
              ) : (
                <ul className="audio-vault scroll-slim mt-4 max-h-[360px] space-y-2.5 overflow-y-auto pr-1">
                  {orderedClips.map((clip, index) => {
                    const isPreSos = (clip.label || '').toLowerCase().includes('pre-sos');
                    return (
                      <li
                        key={clip.id || `${clip.timestamp || 'clip'}-${index}`}
                        className={`rounded-2xl border p-3 ${
                          isPreSos
                            ? 'border-amber-200/50 bg-amber-100/10'
                            : 'border-white/15 bg-white/[0.06]'
                        }`}
                      >
                        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                          <span
                            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[9px] font-bold uppercase tracking-[0.14em] ${
                              isPreSos
                                ? 'bg-amber-200/25 text-amber-50'
                                : 'bg-white/15 text-white/80'
                            }`}
                          >
                            {isPreSos ? (
                              <Route className="h-3 w-3" />
                            ) : (
                              <Mic className="h-3 w-3" />
                            )}
                            {clip.label || (isPreSos ? 'Pre-SOS 5s Clip' : `Live Clip ${index}`)}
                          </span>
                          <span className="font-mono text-[10px] text-white/55">
                            {formatClipTime(clip.timestamp)}
                          </span>
                        </div>
                        <audio controls preload="metadata" src={clip.dataUrl} />
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          </div>
        </div>

        <p className="mt-6 text-center text-[10px] leading-5 text-white/55">
          Private live link · location trail and 5-second voice evidence update automatically while the
          voice guard is active.
        </p>
      </main>
    </div>
  );
}
