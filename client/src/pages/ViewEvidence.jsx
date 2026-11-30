import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { AlertTriangle, ExternalLink, MapPin, Mic } from 'lucide-react';
import { socket } from '../utils/socket.js';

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

function hasValidCoords(lat, lng) {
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

function EvidenceMap({ lat, lng }) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const markerRef = useRef(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return undefined;

    const map = L.map(container, { zoomControl: true });
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors'
    }).addTo(map);

    map.setView([lat, lng], 16);
    mapRef.current = map;

    const marker = L.circleMarker([lat, lng], {
      radius: 10,
      color: '#ffffff',
      weight: 3,
      fillColor: '#ef4444',
      fillOpacity: 1
    }).addTo(map);
    marker.bindPopup('Victim live location').openPopup();
    markerRef.current = marker;

    let observer;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => map.invalidateSize());
      observer.observe(container);
    }

    return () => {
      if (observer) observer.disconnect();
      markerRef.current = null;
      mapRef.current = null;
      map.remove();
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const marker = markerRef.current;
    if (!map || !marker) return;

    marker.setLatLng([lat, lng]);
    marker.getPopup().setContent('Victim live location');
    map.panTo([lat, lng], { animate: true });
  }, [lat, lng]);

  return <div ref={containerRef} className="h-64 w-full overflow-hidden rounded-2xl sm:h-72" />;
}

function WaitingBox({ icon: Icon, title, body }) {
  return (
    <div className="flex items-start gap-3 rounded-2xl border border-white/[0.07] bg-black/25 p-4">
      <span className="mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-white/[0.04] text-zinc-500">
        <Icon className="h-4 w-4" />
      </span>
      <div>
        <p className="text-sm font-semibold text-zinc-200">{title}</p>
        <p className="mt-1 text-xs leading-relaxed text-zinc-500">{body}</p>
      </div>
    </div>
  );
}

export default function ViewEvidence({ sessionId }) {
  const [session, setSession] = useState(null);
  const [status, setStatus] = useState('loading');
  const [connected, setConnected] = useState(socket.connected);

  useEffect(() => {
    let alive = true;
    setStatus('loading');
    setSession(null);

    const applySession = (next) => {
      if (!alive || !next) return;
      setSession(next);
      setStatus('ready');
    };

    const load = async () => {
      try {
        const response = await fetch(`/api/session/${encodeURIComponent(sessionId)}`, {
          headers: { Accept: 'application/json' }
        });
        if (!alive) return;

        if (response.ok) {
          const data = await response.json();
          applySession(data.session);
        } else if (response.status === 404) {
          setStatus('missing');
        } else {
          setStatus('missing');
        }
      } catch (error) {
        if (alive) setStatus('missing');
      }
    };

    const watch = () => {
      socket.emit('watch-session', { sessionId });
    };

    const onConnect = () => {
      if (!alive) return;
      setConnected(true);
      watch();
      load();
    };

    const onDisconnect = () => {
      if (alive) setConnected(false);
    };

    const onState = (next) => {
      if (next && next.sessionId === sessionId) applySession(next);
    };

    const onUpdate = (next) => {
      if (next && next.sessionId === sessionId) applySession(next);
    };

    const onVisible = () => {
      if (document.visibilityState === 'visible') load();
    };

    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    socket.on('session-state', onState);
    socket.on('session-updated', onUpdate);
    document.addEventListener('visibilitychange', onVisible);

    if (socket.connected) watch();
    load();

    return () => {
      alive = false;
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
      socket.off('session-state', onState);
      socket.off('session-updated', onUpdate);
      document.removeEventListener('visibilitychange', onVisible);
      socket.emit('unwatch-session', { sessionId });
    };
  }, [sessionId]);

  if (status === 'loading') {
    return (
      <main className="flex min-h-[100dvh] items-center justify-center px-5">
        <p className="animate-pulse text-xs uppercase tracking-[0.24em] text-zinc-500">
          Opening live evidence…
        </p>
      </main>
    );
  }

  if (status === 'missing' || !session) {
    return (
      <main className="flex min-h-[100dvh] items-center justify-center px-5">
        <div className="panel w-full max-w-sm p-6 text-center">
          <p className="text-sm font-semibold text-white">This live link is not active.</p>
          <p className="mt-2 text-xs leading-relaxed text-zinc-500">
            The session may have expired or the link is incomplete. Ask the sender for a fresh
            alert link.
          </p>
          <a href="/" className="btn-ghost mt-5 w-full">
            Open VoxShield
          </a>
        </div>
      </main>
    );
  }

  const mapReady = hasValidCoords(session.lat, session.lng);
  const clips = Array.isArray(session.audioClips) ? session.audioClips.slice().reverse() : [];
  const triggerTime = formatTriggerTime(session.triggeredAt);
  const googleMapsUrl = mapReady
    ? `https://www.google.com/maps?q=${session.lat},${session.lng}`
    : null;

  return (
    <main className="mx-auto min-h-[100dvh] w-full max-w-lg px-4 py-5 sm:py-8">
      <section className="sos-flash rounded-2xl border border-red-500/30 bg-red-950/40 p-5 shadow-alert">
        <div className="flex items-start gap-3">
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-red-500/15 text-red-400 ring-1 ring-red-500/30">
            <AlertTriangle className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-red-300">
                Emergency alert
              </p>
              <span
                className={[
                  'inline-flex items-center gap-1 text-[9px] font-bold uppercase tracking-[0.16em]',
                  connected ? 'text-emerald-300' : 'text-amber-300'
                ].join(' ')}
              >
                <span
                  className={[
                    'h-1.5 w-1.5 rounded-full',
                    connected ? 'bg-emerald-400' : 'bg-amber-400'
                  ].join(' ')}
                />
                {connected ? 'Live' : 'Reconnecting'}
              </span>
            </div>
            <h1 className="mt-1 text-xl font-bold tracking-tight text-white">
              Live voice &amp; location
            </h1>
            <p className="mt-1.5 text-xs text-red-200/80">Triggered {triggerTime}</p>
          </div>
        </div>
      </section>

      <section className="mt-4 rounded-2xl border border-white/[0.07] bg-panel/80 p-4 shadow-2xl shadow-black/30">
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="text-[10px] font-bold uppercase tracking-[0.2em] text-zinc-500">
            Live map
          </h2>
          {googleMapsUrl ? (
            <a
              href={googleMapsUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-3 py-2 text-[10px] font-semibold uppercase tracking-[0.1em] text-zinc-200 transition hover:bg-white/[0.08]"
            >
              <ExternalLink className="h-3 w-3" />
              Open in Google Maps
            </a>
          ) : null}
        </div>

        {mapReady ? (
          <>
            <EvidenceMap lat={session.lat} lng={session.lng} />
            <p className="mt-2.5 flex items-center gap-1.5 font-mono text-[11px] text-zinc-400">
              <MapPin className="h-3 w-3 text-red-400" />
              {session.lat.toFixed(5)}, {session.lng.toFixed(5)}
            </p>
          </>
        ) : (
          <WaitingBox
            icon={MapPin}
            title="Waiting for live GPS"
            body="The map appears as soon as the victim's phone shares its coordinates."
          />
        )}
      </section>

      <section className="mt-4 rounded-2xl border border-white/[0.07] bg-panel/80 p-4 shadow-2xl shadow-black/30">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-[10px] font-bold uppercase tracking-[0.2em] text-zinc-500">
            Voice recordings
          </h2>
          <span className="chip">
            <Mic className="h-3 w-3" />
            {clips.length} clips
          </span>
        </div>

        {clips.length === 0 ? (
          <WaitingBox
            icon={Mic}
            title="Listening for the first clip"
            body="Recorded 5-second voice clips appear here as soon as they are captured."
          />
        ) : (
          <ul className="audio-vault space-y-2.5">
            {clips.map((clip, index) => (
              <li
                key={clip.id || `${clip.timestamp || 'clip'}-${index}`}
                className="rounded-xl border border-white/[0.06] bg-black/25 p-3"
              >
                <div className="mb-2 flex items-center justify-between text-[10px] uppercase tracking-[0.14em] text-zinc-500">
                  <span>Clip {clips.length - index}</span>
                  <span className="font-mono normal-case tracking-normal text-zinc-400">
                    {formatClipTime(clip.timestamp)}
                  </span>
                </div>
                <audio controls preload="metadata" src={clip.audioBase64} />
              </li>
            ))}
          </ul>
        )}
      </section>

      <p className="mt-5 text-center text-[10px] leading-relaxed text-zinc-600">
        Private live link. Location and voice evidence update automatically while the guard is
        active.
      </p>
    </main>
  );
}
