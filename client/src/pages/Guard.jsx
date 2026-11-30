import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  EyeOff,
  KeyRound,
  Lock,
  MapPin,
  Mic,
  MicOff,
  Radio,
  Satellite,
  Shield,
  ShieldAlert,
  User,
  Volume2,
  X
} from 'lucide-react';
import { socket } from '../utils/socket.js';

const PANIC_KEYWORDS = [
  'bachao',
  'help',
  'chhodo',
  'gaadi roko',
  'galat rasta',
  'save me',
  'police',
  'roko',
  'mat karo'
];

const FALLBACK_SIM_START = { lat: 25.4358, lng: 81.8463, accuracy: 12, speed: 0 };
const MAX_TRANSCRIPT_BUFFER = 4000;

function normalizeSpeech(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function detectSpeechTrigger(text, secretPhrase) {
  const haystack = normalizeSpeech(text);
  if (!haystack) return null;

  const secret = normalizeSpeech(secretPhrase);
  if (secret.length >= 3 && haystack.includes(secret)) return secretPhrase.trim();

  for (const keyword of PANIC_KEYWORDS) {
    const needle = normalizeSpeech(keyword);
    if (needle && haystack.includes(needle)) return keyword;
  }

  return null;
}

function formatGps(location) {
  if (!location) return '';
  const latDir = location.lat >= 0 ? 'N' : 'S';
  const lngDir = location.lng >= 0 ? 'E' : 'W';
  const accuracy =
    typeof location.accuracy === 'number' && Number.isFinite(location.accuracy)
      ? ` (±${Math.round(location.accuracy)}m)`
      : '';
  return `${Math.abs(location.lat).toFixed(4)}° ${latDir}, ${Math.abs(location.lng).toFixed(
    4
  )}° ${lngDir}${accuracy}`;
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('Unable to read audio blob'));
    reader.readAsDataURL(blob);
  });
}

function takeTranscriptSnapshot(bufferRef) {
  const text = String(bufferRef.current || '').trim().slice(0, MAX_TRANSCRIPT_BUFFER);
  bufferRef.current = '';
  return text;
}

function StealthScreen({ sosActive, onUnlock }) {
  const [now, setNow] = useState(() => new Date());
  const lastTapRef = useRef(0);

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  const handleTap = () => {
    const stamp = Date.now();
    if (stamp - lastTapRef.current < 450) {
      lastTapRef.current = 0;
      onUnlock();
      return;
    }
    lastTapRef.current = stamp;
  };

  return (
    <div
      className="fixed inset-0 z-[999] flex min-h-[100dvh] flex-col items-center justify-center bg-black"
      role="dialog"
      aria-label="Stealth guard screen"
    >
      <span
        aria-hidden="true"
        className="absolute right-3 top-3 h-1.5 w-1.5 rounded-full"
        style={{
          backgroundColor: sosActive ? '#7f1d1d' : '#3f3f46',
          opacity: sosActive ? 0.9 : 0.5
        }}
      />

      <div className="stealth-clock text-6xl font-extralight sm:text-7xl" style={{ color: '#3f3f46' }}>
        {now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })}
      </div>
      <p className="mt-4 text-[10px] uppercase tracking-[0.34em]" style={{ color: '#27272a' }}>
        {now.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })}
      </p>

      <button
        type="button"
        onPointerUp={handleTap}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            onUnlock();
          }
        }}
        aria-label="Double-tap bottom bar to unlock Guard UI"
        className="absolute inset-x-0 bottom-0 flex h-24 w-full items-end justify-center pb-6 outline-none"
      >
        <span className="text-[9px] uppercase tracking-[0.3em]" style={{ color: '#1f2937' }}>
          Double-tap bottom bar to unlock Guard UI
        </span>
      </button>
    </div>
  );
}

function Toggle({ checked, onChange, title, description, icon: Icon, disabled = false }) {
  return (
    <label
      className={[
        'flex cursor-pointer items-start gap-3 rounded-xl border p-3.5 transition',
        checked ? 'border-emerald-400/25 bg-emerald-400/[0.05]' : 'border-white/[0.06] bg-black/20',
        disabled ? 'cursor-not-allowed opacity-60' : 'hover:border-white/15'
      ].join(' ')}
    >
      <span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-white/[0.04] text-zinc-300">
        <Icon className="h-4 w-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold text-zinc-200">{title}</span>
        <span className="mt-0.5 block text-[11px] leading-relaxed text-zinc-500">{description}</span>
      </span>
      <span
        role="switch"
        aria-checked={checked}
        aria-label={title}
        className={[
          'relative mt-0.5 inline-flex h-6 w-11 shrink-0 items-center rounded-full transition',
          checked ? 'bg-emerald-500' : 'bg-zinc-700'
        ].join(' ')}
      >
        <input
          type="checkbox"
          className="sr-only"
          checked={checked}
          disabled={disabled}
          onChange={(event) => onChange(event.target.checked)}
        />
        <span
          className={[
            'h-4 w-4 rounded-full bg-white shadow transition',
            checked ? 'translate-x-6' : 'translate-x-1'
          ].join(' ')}
        />
      </span>
    </label>
  );
}

function CapabilityRow({ label, supported, note }) {
  return (
    <div className="flex items-center justify-between gap-3 py-1.5">
      <span className="text-xs text-zinc-400">{label}</span>
      <span
        className={[
          'inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-[0.12em]',
          supported ? 'text-emerald-400' : 'text-zinc-600'
        ].join(' ')}
      >
        {supported ? <Check className="h-3 w-3" /> : <X className="h-3 w-3" />}
        {supported ? 'Ready' : note || 'Unsupported'}
      </span>
    </div>
  );
}

function Guard({ navigate }) {
  const [contactName, setContactName] = useState('');
  const [secretPhrase, setSecretPhrase] = useState('');
  const [formError, setFormError] = useState('');

  const [armed, setArmed] = useState(false);
  const [sosActive, setSosActive] = useState(false);
  const [triggerReason, setTriggerReason] = useState('');
  const [stealth, setStealth] = useState(false);
  const [unlocked, setUnlocked] = useState(false);
  const [testMode, setTestMode] = useState(false);
  const [simulateWalk, setSimulateWalk] = useState(false);

  const [gpsData, setGpsData] = useState(null);
  const [gpsState, setGpsState] = useState('acquiring');
  const [gpsError, setGpsError] = useState('');
  const [micState, setMicState] = useState('idle');
  const [speechState, setSpeechState] = useState('idle');
  const [wakeLockState, setWakeLockState] = useState('idle');
  const [audioLevel, setAudioLevel] = useState(0);
  const [packetsSent, setPacketsSent] = useState(0);
  const [clipsSent, setClipsSent] = useState(0);
  const [lastPacketAt, setLastPacketAt] = useState(null);

  const capabilities = useMemo(
    () => ({
      geolocation: typeof navigator !== 'undefined' && 'geolocation' in navigator,
      speech:
        typeof window !== 'undefined' &&
        Boolean(window.SpeechRecognition || window.webkitSpeechRecognition),
      recorder:
        typeof window !== 'undefined' &&
        typeof window.MediaRecorder !== 'undefined' &&
        Boolean(navigator.mediaDevices && navigator.mediaDevices.getUserMedia),
      audioContext:
        typeof window !== 'undefined' &&
        Boolean(window.AudioContext || window.webkitAudioContext),
      wakeLock: typeof navigator !== 'undefined' && 'wakeLock' in navigator
    }),
    []
  );

  const mountedRef = useRef(true);
  const armedRef = useRef(false);
  const sosRef = useRef(false);
  const gpsRef = useRef(null);
  const lastRealGpsRef = useRef(null);
  const simulateRef = useRef(false);
  const gpsSourceRef = useRef(null);
  const secretPhraseRef = useRef('');
  const guardConfigRef = useRef({ contactName: '', secretPhrase: '' });
  const serverArmedRef = useRef(false);

  const watchIdRef = useRef(null);
  const simTimerRef = useRef(null);

  const recognitionRef = useRef(null);
  const streamRef = useRef(null);
  const audioContextRef = useRef(null);
  const analyserRef = useRef(null);
  const rafRef = useRef(null);
  const levelUpdateRef = useRef(0);
  const loudSinceRef = useRef(null);

  const transcriptBufferRef = useRef('');
  const packetTimerRef = useRef(null);
  const recorderRef = useRef(null);

  const triggerSosRef = useRef(null);
  const startNextSegmentRef = useRef(null);
  const scheduleTickRef = useRef(null);
  const sendEvidenceRef = useRef(null);

  const emitLocationPing = useCallback((location) => {
    if (!location) return;
    socket.emit('location-ping', {
      lat: location.lat,
      lng: location.lng,
      accuracy: typeof location.accuracy === 'number' ? location.accuracy : null,
      speed: typeof location.speed === 'number' ? location.speed : null,
      timestamp: location.timestamp || new Date().toISOString()
    });
  }, []);

  const startGpsWatch = useCallback(() => {
    if (!capabilities.geolocation) {
      setGpsState('unsupported');
      setGpsError('This browser does not expose the Geolocation API.');
      return;
    }

    if (watchIdRef.current !== null) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }

    setGpsError('');
    setGpsState('acquiring');

    watchIdRef.current = navigator.geolocation.watchPosition(
      (position) => {
        const location = {
          lat: position.coords.latitude,
          lng: position.coords.longitude,
          accuracy: Math.round(position.coords.accuracy),
          speed: typeof position.coords.speed === 'number' ? position.coords.speed : null,
          timestamp: new Date().toISOString()
        };

        lastRealGpsRef.current = location;
        if (simulateRef.current) return;

        gpsRef.current = location;
        gpsSourceRef.current = 'hardware';
        if (!mountedRef.current) return;
        setGpsData(location);
        setGpsState('locked');
        setGpsError('');
        if (armedRef.current) emitLocationPing(location);
      },
      (error) => {
        if (simulateRef.current) return;
        if (!mountedRef.current) return;

        if (error && error.code === 1) {
          setGpsState('denied');
          setGpsError('Location permission was denied. Allow location for this site, then retry.');
        } else {
          setGpsState('acquiring');
          setGpsError('No satellite fix yet. Move near a window or retry the permission.');
        }
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
    );
  }, [capabilities.geolocation, emitLocationPing]);

  useEffect(() => {
    simulateRef.current = simulateWalk;

    if (simTimerRef.current) {
      clearInterval(simTimerRef.current);
      simTimerRef.current = null;
    }

    if (!simulateWalk) {
      if (gpsSourceRef.current === 'simulated') {
        if (lastRealGpsRef.current) {
          gpsRef.current = lastRealGpsRef.current;
          gpsSourceRef.current = 'hardware';
          setGpsData(lastRealGpsRef.current);
          setGpsState('locked');
          if (armedRef.current) emitLocationPing(lastRealGpsRef.current);
        } else {
          gpsRef.current = null;
          gpsSourceRef.current = null;
          setGpsData(null);
          setGpsState('acquiring');
        }
      }
      return;
    }

    const seed = gpsRef.current || lastRealGpsRef.current || FALLBACK_SIM_START;
    const startLocation = {
      lat: seed.lat,
      lng: seed.lng,
      accuracy: Number.isFinite(seed.accuracy) ? seed.accuracy : 12,
      speed: typeof seed.speed === 'number' ? seed.speed : 0,
      timestamp: new Date().toISOString()
    };

    gpsSourceRef.current = 'simulated';
    gpsRef.current = startLocation;
    setGpsData(startLocation);
    setGpsState('simulated');
    if (armedRef.current) emitLocationPing(startLocation);

    simTimerRef.current = setInterval(() => {
      const current = gpsRef.current || startLocation;
      const nextLocation = {
        lat: Number((current.lat + 0.00015).toFixed(6)),
        lng: Number((current.lng + 0.00015).toFixed(6)),
        accuracy: 12,
        speed: typeof current.speed === 'number' ? current.speed : 0,
        timestamp: new Date().toISOString()
      };

      gpsRef.current = nextLocation;
      if (!mountedRef.current) return;
      setGpsData(nextLocation);
      setGpsState('simulated');
      if (armedRef.current) emitLocationPing(nextLocation);
    }, 3000);

    return () => {
      if (simTimerRef.current) {
        clearInterval(simTimerRef.current);
        simTimerRef.current = null;
      }
    };
  }, [emitLocationPing, simulateWalk]);

  const sendEvidence = useCallback((packet) => {
    socket.emit('evidence-packet', {
      transcript: packet.transcript || '',
      audioBase64: packet.audioBase64 || null,
      location: packet.location || null,
      timestamp: new Date().toISOString()
    });

    setPacketsSent((count) => count + 1);
    if (packet.audioBase64) setClipsSent((count) => count + 1);
    setLastPacketAt(new Date().toISOString());
  }, []);

  const scheduleTick = useCallback(() => {
    if (packetTimerRef.current) clearTimeout(packetTimerRef.current);
    packetTimerRef.current = null;

    if (!sosRef.current || !mountedRef.current) return;

    packetTimerRef.current = setTimeout(() => {
      packetTimerRef.current = null;
      if (!sosRef.current || !mountedRef.current) return;

      const recorder = recorderRef.current;
      if (recorder && recorder.state !== 'inactive') {
        try {
          recorder.stop();
          return;
        } catch (error) {
          recorderRef.current = null;
        }
      }

      if (recorder && recorder.state === 'inactive') {
        recorderRef.current = null;
      }

      sendEvidenceRef.current?.({
        transcript: takeTranscriptSnapshot(transcriptBufferRef),
        location: gpsRef.current,
        audioBase64: null
      });

      if (streamRef.current && typeof MediaRecorder !== 'undefined') {
        startNextSegmentRef.current?.();
      }
      scheduleTickRef.current?.();
    }, 3000);
  }, []);

  const startRecorderSegment = useCallback(() => {
    if (!sosRef.current || !mountedRef.current) return;
    if (typeof MediaRecorder === 'undefined') return;

    const stream = streamRef.current;
    if (!stream) return;

    let recorder;
    try {
      const supportsWebm =
        typeof MediaRecorder.isTypeSupported !== 'function' ||
        MediaRecorder.isTypeSupported('audio/webm');
      recorder = supportsWebm
        ? new MediaRecorder(stream, { mimeType: 'audio/webm' })
        : new MediaRecorder(stream);
    } catch (error) {
      return;
    }

    const chunks = [];
    recorderRef.current = recorder;

    recorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) chunks.push(event.data);
    };

    recorder.onerror = () => {
      if (recorderRef.current === recorder) recorderRef.current = null;
    };

    recorder.onstop = () => {
      if (recorderRef.current === recorder) recorderRef.current = null;

      const transcript = takeTranscriptSnapshot(transcriptBufferRef);
      const location = gpsRef.current;
      const keepGoing = sosRef.current && mountedRef.current;

      if (keepGoing) {
        startNextSegmentRef.current?.();
        scheduleTickRef.current?.();
      }

      const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
      if (!blob.size) {
        if (keepGoing) {
          sendEvidenceRef.current?.({ transcript, location, audioBase64: null });
        }
        return;
      }

      blobToDataUrl(blob)
        .then((audioBase64) => {
          if (mountedRef.current) {
            sendEvidenceRef.current?.({ transcript, location, audioBase64 });
          }
        })
        .catch(() => {
          if (mountedRef.current) {
            sendEvidenceRef.current?.({ transcript, location, audioBase64: null });
          }
        });
    };

    try {
      recorder.start();
    } catch (error) {
      recorderRef.current = null;
    }
  }, []);

  useEffect(() => {
    sendEvidenceRef.current = sendEvidence;
    startNextSegmentRef.current = startRecorderSegment;
    scheduleTickRef.current = scheduleTick;
  }, [scheduleTick, sendEvidence, startRecorderSegment]);

  const startEvidenceStreaming = useCallback(() => {
    if (packetTimerRef.current) return;
    if (streamRef.current && typeof MediaRecorder !== 'undefined') {
      startRecorderSegment();
    }
    scheduleTick();
  }, [scheduleTick, startRecorderSegment]);

  const stopEvidenceStreaming = useCallback(() => {
    if (packetTimerRef.current) {
      clearTimeout(packetTimerRef.current);
      packetTimerRef.current = null;
    }

    const recorder = recorderRef.current;
    recorderRef.current = null;
    if (recorder) {
      recorder.ondataavailable = null;
      recorder.onstop = null;
      recorder.onerror = null;
      if (recorder.state !== 'inactive') {
        try {
          recorder.stop();
        } catch (error) {
          /* recorder already closed */
        }
      }
    }
  }, []);

  const triggerSos = useCallback(
    (reason) => {
      if (sosRef.current) return;

      sosRef.current = true;
      setSosActive(true);
      setTriggerReason(reason);
      setUnlocked(true);

      socket.emit('sos-triggered', {
        reason,
        timestamp: new Date().toISOString(),
        location: gpsRef.current
      });

      startEvidenceStreaming();
    },
    [startEvidenceStreaming]
  );

  useEffect(() => {
    triggerSosRef.current = triggerSos;
  }, [triggerSos]);

  const stopSpeechRecognition = useCallback(() => {
    const recognition = recognitionRef.current;
    recognitionRef.current = null;
    if (!recognition) return;

    recognition.onstart = null;
    recognition.onresult = null;
    recognition.onerror = null;
    recognition.onend = null;

    try {
      recognition.abort();
    } catch (error) {
      /* recognition already stopped */
    }
  }, []);

  const startSpeechRecognition = useCallback(() => {
    if (!capabilities.speech) {
      setSpeechState('unsupported');
      return;
    }

    stopSpeechRecognition();

    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    let recognition;
    try {
      recognition = new Recognition();
    } catch (error) {
      setSpeechState('error');
      return;
    }

    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = 'hi-IN';

    recognition.onstart = () => {
      if (mountedRef.current) setSpeechState('listening');
    };

    recognition.onresult = (event) => {
      let interim = '';

      for (let index = event.resultIndex; index < event.results.length; index += 1) {
        const result = event.results[index];
        const transcript = result[0] && result[0].transcript ? result[0].transcript : '';

        if (result.isFinal) {
          const cleaned = transcript.trim();
          if (cleaned) {
            transcriptBufferRef.current = `${transcriptBufferRef.current} ${cleaned}`
              .trim()
              .slice(-MAX_TRANSCRIPT_BUFFER);
          }

          const match = detectSpeechTrigger(transcript, secretPhraseRef.current);
          if (match && !sosRef.current) {
            triggerSosRef.current?.(`Voice Trigger: "${match}"`);
          }
        } else {
          interim += ` ${transcript}`;
        }
      }

      if (interim.trim()) {
        const match = detectSpeechTrigger(interim, secretPhraseRef.current);
        if (match && !sosRef.current) {
          triggerSosRef.current?.(`Voice Trigger: "${match}"`);
        }
      }
    };

    recognition.onerror = (event) => {
      if (!mountedRef.current) return;
      const code = event.error || '';

      if (code === 'no-speech' || code === 'aborted') return;
      if (code === 'not-allowed' || code === 'service-not-allowed') {
        setSpeechState('denied');
        return;
      }
      setSpeechState('error');
    };

    recognition.onend = () => {
      if (!armedRef.current) {
        if (mountedRef.current) setSpeechState('idle');
        return;
      }

      setTimeout(() => {
        if (!armedRef.current || !mountedRef.current) return;
        try {
          recognition.start();
        } catch (error) {
          /* Chrome may still be finalising the previous session */
        }
      }, 250);
    };

    recognitionRef.current = recognition;

    try {
      recognition.start();
      setSpeechState('listening');
    } catch (error) {
      setSpeechState('error');
    }
  }, [capabilities.speech, stopSpeechRecognition]);

  const stopShoutDetector = useCallback(() => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    rafRef.current = null;
    analyserRef.current = null;
    loudSinceRef.current = null;

    if (audioContextRef.current) {
      const context = audioContextRef.current;
      audioContextRef.current = null;
      context.close().catch(() => {});
    }

    if (mountedRef.current) setAudioLevel(0);
  }, []);

  const startShoutDetector = useCallback(
    (stream) => {
      stopShoutDetector();

      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass || !stream) return;

      try {
        const context = new AudioContextClass();
        if (context.state === 'suspended') context.resume().catch(() => {});

        const source = context.createMediaStreamSource(stream);
        const analyser = context.createAnalyser();
        analyser.fftSize = 512;
        source.connect(analyser);

        audioContextRef.current = context;
        analyserRef.current = analyser;

        const timeDomain = new Uint8Array(analyser.fftSize);

        const tick = () => {
          if (!analyserRef.current || !mountedRef.current) return;

          analyserRef.current.getByteTimeDomainData(timeDomain);

          let sum = 0;
          for (let index = 0; index < timeDomain.length; index += 1) {
            const sample = (timeDomain[index] - 128) / 128;
            sum += sample * sample;
          }
          const rms = Math.sqrt(sum / timeDomain.length);
          const now = performance.now();

          if (now - levelUpdateRef.current >= 80) {
            levelUpdateRef.current = now;
            setAudioLevel(Math.min(1, rms * 2.6));
          }

          if (armedRef.current && !sosRef.current) {
            if (rms > 0.38) {
              if (loudSinceRef.current === null) {
                loudSinceRef.current = now;
              } else if (now - loudSinceRef.current > 400) {
                loudSinceRef.current = null;
                triggerSosRef.current?.('Acoustic Scream / High-Decibel Spike Detected');
              }
            } else {
              loudSinceRef.current = null;
            }
          } else {
            loudSinceRef.current = null;
          }

          rafRef.current = requestAnimationFrame(tick);
        };

        rafRef.current = requestAnimationFrame(tick);
      } catch (error) {
        if (mountedRef.current) setMicState('error');
      }
    },
    [stopShoutDetector]
  );

  const startMicrophone = useCallback(async () => {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setMicState('unsupported');
      return null;
    }

    setMicState('requesting');

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!mountedRef.current || !armedRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return null;
      }

      streamRef.current = stream;
      setMicState('live');
      startShoutDetector(stream);

      if (sosRef.current) startRecorderSegment();

      return stream;
    } catch (error) {
      if (!mountedRef.current) return null;
      const denied =
        error &&
        (error.name === 'NotAllowedError' ||
          error.name === 'SecurityError' ||
          error.name === 'PermissionDeniedError');
      setMicState(denied ? 'denied' : 'error');
      return null;
    }
  }, [startRecorderSegment, startShoutDetector]);

  const acquireWakeLock = useCallback(async () => {
    if (!('wakeLock' in navigator)) {
      if (mountedRef.current) setWakeLockState('unsupported');
      return;
    }

    try {
      const sentinel = await navigator.wakeLock.request('screen');
      wakeLockRef.current = sentinel;
      if (mountedRef.current) setWakeLockState('active');

      sentinel.addEventListener('release', () => {
        if (mountedRef.current) setWakeLockState('released');
      });
    } catch (error) {
      if (mountedRef.current) setWakeLockState('error');
    }
  }, []);

  const stopAllSensors = useCallback(() => {
    stopSpeechRecognition();
    stopShoutDetector();
    stopEvidenceStreaming();

    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }

    if (wakeLockRef.current) {
      const sentinel = wakeLockRef.current;
      wakeLockRef.current = null;
      try {
        sentinel.release();
      } catch (error) {
        /* sentinel already released */
      }
    }
  }, [stopEvidenceStreaming, stopShoutDetector, stopSpeechRecognition]);

  const disarmGuard = useCallback(() => {
    if (!armedRef.current) return;

    armedRef.current = false;
    sosRef.current = false;

    setArmed(false);
    setSosActive(false);
    setStealth(false);
    setUnlocked(false);
    setTriggerReason('');
    setSpeechState('idle');
    setMicState('idle');
    setWakeLockState('idle');
    setAudioLevel(0);
    setPacketsSent(0);
    setClipsSent(0);
    setLastPacketAt(null);

    transcriptBufferRef.current = '';
    stopAllSensors();
  }, [stopAllSensors]);

  const handleActivate = async (event) => {
    event.preventDefault();
    if (armedRef.current) return;

    const contact = contactName.trim();
    const phrase = secretPhrase.trim();

    if (!contact || !phrase) {
      setFormError('Enter a guardian contact name and a secret phrase before arming.');
      return;
    }

    setFormError('');
    guardConfigRef.current = { contactName: contact, secretPhrase: phrase };
    secretPhraseRef.current = phrase;

    armedRef.current = true;
    sosRef.current = false;

    setArmed(true);
    setSosActive(false);
    setTriggerReason('');
    setPacketsSent(0);
    setClipsSent(0);
    setLastPacketAt(null);
    setStealth(!testMode);
    setUnlocked(false);
    setSpeechState('starting');
    transcriptBufferRef.current = '';

    socket.emit('guard-armed', {
      secretPhrase: phrase,
      contactName: contact,
      location: gpsRef.current
    });

    acquireWakeLock();
    await startMicrophone();
    if (!mountedRef.current || !armedRef.current) return;
    startSpeechRecognition();
  };

  const handleUnlock = () => {
    setStealth(false);
    setUnlocked(true);
  };

  useEffect(() => {
    const handleConnect = () => {
      if (!armedRef.current) return;
      serverArmedRef.current = false;
      socket.emit('guard-armed', {
        secretPhrase: guardConfigRef.current.secretPhrase,
        contactName: guardConfigRef.current.contactName,
        location: gpsRef.current
      });
    };

    socket.on('connect', handleConnect);
    return () => socket.off('connect', handleConnect);
  }, []);

  useEffect(() => {
    const handleSyncState = (nextState) => {
      if (!nextState || !armedRef.current) return;

      if (
        nextState.deviceConnected &&
        nextState.secretPhrase &&
        nextState.secretPhrase === secretPhraseRef.current
      ) {
        serverArmedRef.current = true;
        return;
      }

      const looksReset =
        serverArmedRef.current &&
        nextState.status === 'SAFE' &&
        !nextState.deviceConnected &&
        !nextState.guardSocketId &&
        !nextState.secretPhrase &&
        Array.isArray(nextState.transcripts) &&
        nextState.transcripts.length === 0;

      if (looksReset) {
        serverArmedRef.current = false;
        disarmGuard();
      }
    };

    socket.on('sync-state', handleSyncState);
    return () => socket.off('sync-state', handleSyncState);
  }, [disarmGuard]);

  useEffect(() => {
    mountedRef.current = true;
    serverArmedRef.current = false;
    startGpsWatch();

    return () => {
      mountedRef.current = false;
      armedRef.current = false;
      sosRef.current = false;

      if (watchIdRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }

      if (simTimerRef.current) {
        clearInterval(simTimerRef.current);
        simTimerRef.current = null;
      }

      stopSpeechRecognition();
      stopShoutDetector();
      stopEvidenceStreaming();

      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
      }

      if (wakeLockRef.current) {
        const sentinel = wakeLockRef.current;
        wakeLockRef.current = null;
        try {
          sentinel.release();
        } catch (error) {
          /* sentinel already released */
        }
      }
    };
  }, [startGpsWatch, stopEvidenceStreaming, stopShoutDetector, stopSpeechRecognition]);

  if (armed && stealth) {
    return <StealthScreen sosActive={sosActive} onUnlock={handleUnlock} />;
  }

  const micLive = micState === 'live';
  const showControls = armed && (testMode || unlocked);

  const statusLabel = sosActive
    ? 'SOS ACTIVE — LIVE EVIDENCE STREAMING'
    : 'GUARD ACTIVE — LISTENING SILENTLY';

  const speechCopy = {
    idle: 'Inactive until Guard Mode starts.',
    starting: 'Starting hi-IN listening…',
    listening: 'Listening continuously on hi-IN.',
    denied: 'Microphone permission for speech was denied.',
    unsupported: 'Web Speech API is unavailable — Chrome or Edge is required.',
    error: 'Speech service error. Manual SOS is still available.'
  }[speechState];

  const micCopy = {
    idle: 'Inactive until Guard Mode starts.',
    requesting: 'Waiting for microphone permission…',
    live: 'Microphone live — scream detector and audio clips active.',
    denied: 'Microphone permission was denied — audio clips unavailable.',
    unsupported: 'MediaRecorder or microphone capture is unavailable.',
    error: 'Microphone capture failed — audio clips unavailable.'
  }[micState];

  return (
    <div className="min-h-screen">
      <header className="border-b border-white/[0.05] bg-night/70 backdrop-blur">
        <div className="mx-auto flex w-full max-w-5xl items-center justify-between gap-3 px-4 py-4 sm:px-6">
          <div className="flex items-center gap-3">
            {!armed ? (
              <button
                type="button"
                onClick={() => navigate('/')}
                className="inline-flex items-center gap-2 text-xs font-semibold text-zinc-500 transition hover:text-white"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Home
              </button>
            ) : (
              <span className="inline-flex items-center gap-2 text-xs font-semibold text-zinc-500">
                <Shield className="h-3.5 w-3.5 text-emerald-400" />
                Victim device
              </span>
            )}
            <span className="hidden h-4 w-px bg-white/10 sm:block" />
            <span className="hidden text-[10px] uppercase tracking-[0.18em] text-zinc-600 sm:inline">
              {armed ? (sosActive ? 'Live emergency' : 'Silent listening') : 'Route /guard'}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <span
              className={[
                'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.12em]',
                sosActive
                  ? 'border-red-500/30 bg-red-500/10 text-red-300'
                  : armed
                    ? 'border-emerald-400/25 bg-emerald-400/[0.07] text-emerald-300'
                    : 'border-white/10 bg-white/[0.03] text-zinc-500'
              ].join(' ')}
            >
              <span
                className={[
                  'h-1.5 w-1.5 rounded-full',
                  sosActive
                    ? 'bg-red-400 animate-pulse'
                    : armed
                      ? 'bg-emerald-400'
                      : 'bg-zinc-600'
                ].join(' ')}
              />
              {sosActive ? 'SOS active' : armed ? 'Armed' : 'Setup'}
            </span>

            <button
              type="button"
              onClick={() => window.open('/dashboard', '_blank', 'noopener,noreferrer')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.03] px-2.5 py-1.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-zinc-400 transition hover:bg-white/[0.07] hover:text-white"
            >
              <Activity className="h-3 w-3" />
              Dashboard
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-5xl px-4 py-7 sm:px-6 sm:py-10">
        {!armed ? (
          <div className="grid gap-5 lg:grid-cols-[minmax(0,1.1fr)_minmax(320px,0.9fr)]">
            <section className="panel p-6 sm:p-8">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <span className="chip border-emerald-400/20 bg-emerald-400/[0.06] text-emerald-300">
                    <Shield className="h-3 w-3" />
                    Victim phone
                  </span>
                  <h1 className="mt-4 text-2xl font-bold tracking-tight text-white sm:text-3xl">
                    Activate silent guard
                  </h1>
                  <p className="mt-2 max-w-lg text-sm leading-relaxed text-zinc-400">
                    The screen locks into a black stealth clock while the browser keeps listening for
                    your secret phrase, panic words, and high-decibel screams.
                  </p>
                </div>
              </div>

              <form onSubmit={handleActivate} className="mt-7 space-y-5">
                <div>
                  <label htmlFor="contact-name" className="field-label">
                    Guardian contact name
                  </label>
                  <div className="relative">
                    <User className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-600" />
                    <input
                      id="contact-name"
                      type="text"
                      autoComplete="name"
                      value={contactName}
                      onChange={(event) => setContactName(event.target.value)}
                      placeholder="Who should see the dashboard?"
                      className="field-input pl-10"
                      maxLength={80}
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="secret-phrase" className="field-label">
                    Secret trigger phrase
                  </label>
                  <div className="relative">
                    <KeyRound className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-600" />
                    <input
                      id="secret-phrase"
                      type="text"
                      autoComplete="off"
                      value={secretPhrase}
                      onChange={(event) => setSecretPhrase(event.target.value)}
                      placeholder="Say this naturally to trigger silently"
                      className="field-input pl-10"
                      maxLength={160}
                    />
                  </div>
                  <p className="mt-2 text-[11px] leading-relaxed text-zinc-600">
                    Any spoken match — plus panic words like bachao, help, roko, galat rasta — starts
                    the silent SOS.
                  </p>
                </div>

                <div className="space-y-2.5">
                  <Toggle
                    checked={testMode}
                    onChange={setTestMode}
                    icon={EyeOff}
                    title="Test Mode (Visible Controls)"
                    description="Keep the live mic meter and manual SOS on screen instead of the stealth black screen."
                  />
                  <Toggle
                    checked={simulateWalk}
                    onChange={setSimulateWalk}
                    icon={Satellite}
                    title="Indoor Demo Walk Simulator"
                    description="OFF by default. When ON, coordinates drift +0.00015 every 3 seconds from the real GPS fix (fallback only when hardware GPS is blocked)."
                  />
                </div>

                {formError ? (
                  <div className="flex items-start gap-2 rounded-xl border border-red-500/20 bg-red-500/[0.07] px-3.5 py-3 text-xs text-red-300">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    {formError}
                  </div>
                ) : null}

                <button type="submit" className="btn-danger w-full text-sm uppercase tracking-[0.14em]">
                  <Lock className="h-4 w-4" />
                  Activate Guard Mode
                  <ArrowRight className="h-4 w-4" />
                </button>

                <p className="text-center text-[10px] leading-relaxed text-zinc-600">
                  Microphone, location, and screen wake lock are requested only after you arm the
                  guard. Nothing is recorded before activation.
                </p>
              </form>
            </section>

            <aside className="space-y-4">
              <section className="panel p-5">
                <div className="flex items-center justify-between">
                  <h2 className="text-[10px] font-bold uppercase tracking-[0.2em] text-zinc-500">
                    Hardware status
                  </h2>
                  <Satellite className="h-4 w-4 text-zinc-600" />
                </div>

                <div className="mt-4 space-y-3">
                  <div className="rounded-xl border border-white/[0.06] bg-black/20 p-3.5">
                    <div className="flex items-center gap-2">
                      <span
                        className={[
                          'h-1.5 w-1.5 shrink-0 rounded-full',
                          gpsState === 'locked'
                            ? 'bg-emerald-400'
                            : gpsState === 'simulated'
                              ? 'bg-amber-400'
                              : gpsState === 'acquiring'
                                ? 'bg-amber-400 animate-pulse'
                                : 'bg-red-400'
                        ].join(' ')}
                      />
                      <span
                        className={[
                          'text-[10px] font-bold uppercase tracking-[0.14em]',
                          gpsState === 'locked'
                            ? 'text-emerald-300'
                            : gpsState === 'unsupported'
                              ? 'text-red-300'
                              : 'text-amber-300'
                        ].join(' ')}
                      >
                        {gpsState === 'locked'
                          ? 'GPS LOCKED'
                          : gpsState === 'simulated'
                            ? 'DEMO WALK ACTIVE'
                            : gpsState === 'unsupported'
                              ? 'GPS UNSUPPORTED'
                              : gpsState === 'denied'
                                ? 'GPS PERMISSION DENIED'
                                : 'ACQUIRING REAL GPS SATELLITES...'}
                      </span>
                    </div>

                    <p className="mt-2 font-mono text-xs text-zinc-300">
                      {gpsData
                        ? formatGps(gpsData)
                        : gpsState === 'denied'
                          ? 'Location access is blocked for this site.'
                          : 'Waiting for a real hardware fix.'}
                    </p>

                    {gpsState === 'simulated' ? (
                      <p className="mt-1 text-[10px] leading-relaxed text-amber-300/70">
                        Explicit simulator opt-in · drifting +0.00015 every 3 s. Turn it off for
                        100% genuine coordinates.
                      </p>
                    ) : null}

                    {gpsError && gpsState !== 'simulated' ? (
                      <p className="mt-1 text-[10px] leading-relaxed text-zinc-500">{gpsError}</p>
                    ) : null}

                    {gpsState === 'denied' || gpsState === 'acquiring' || gpsState === 'unsupported' ? (
                      <button
                        type="button"
                        onClick={startGpsWatch}
                        className="mt-2 inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1.5 text-[10px] font-semibold text-zinc-300 transition hover:bg-white/[0.08]"
                      >
                        <MapPin className="h-3 w-3" />
                        Retry GPS permission
                      </button>
                    ) : null}
                  </div>

                  <div className="rounded-xl border border-white/[0.06] bg-black/20 p-3.5">
                    <div className="flex items-center gap-2">
                      {micState === 'live' ? (
                        <Mic className="h-3.5 w-3.5 text-emerald-400" />
                      ) : micState === 'denied' || micState === 'error' ? (
                        <MicOff className="h-3.5 w-3.5 text-red-400" />
                      ) : (
                        <Mic className="h-3.5 w-3.5 text-zinc-600" />
                      )}
                      <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-zinc-400">
                        Microphone
                      </span>
                      <span className="ml-auto text-[9px] uppercase tracking-[0.12em] text-zinc-600">
                        {micState}
                      </span>
                    </div>
                    <p className="mt-2 text-[11px] leading-relaxed text-zinc-500">{micCopy}</p>
                    <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-white/[0.06]">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-teal-300 transition-[width] duration-100"
                        style={{ width: `${Math.round(audioLevel * 100)}%` }}
                      />
                    </div>
                  </div>

                  <div className="rounded-xl border border-white/[0.06] bg-black/20 p-3.5">
                    <div className="flex items-center gap-2">
                      <Volume2 className="h-3.5 w-3.5 text-zinc-500" />
                      <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-zinc-400">
                        Hinglish speech
                      </span>
                      <span className="ml-auto text-[9px] uppercase tracking-[0.12em] text-zinc-600">
                        hi-IN
                      </span>
                    </div>
                    <p className="mt-2 text-[11px] leading-relaxed text-zinc-500">{speechCopy}</p>
                  </div>
                </div>
              </section>

              <section className="panel p-5">
                <h2 className="text-[10px] font-bold uppercase tracking-[0.2em] text-zinc-500">
                  Sensor capabilities
                </h2>
                <div className="mt-3 divide-y divide-white/[0.04]">
                  <CapabilityRow label="Geolocation watch" supported={capabilities.geolocation} />
                  <CapabilityRow label="Web Speech (hi-IN)" supported={capabilities.speech} />
                  <CapabilityRow label="MediaRecorder audio" supported={capabilities.recorder} />
                  <CapabilityRow label="Web Audio scream detector" supported={capabilities.audioContext} />
                  <CapabilityRow label="Screen Wake Lock" supported={capabilities.wakeLock} />
                </div>
              </section>

              <section className="rounded-2xl border border-amber-400/15 bg-amber-400/[0.04] p-4">
                <div className="flex items-start gap-2.5">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                  <p className="text-[11px] leading-relaxed text-amber-200/70">
                    Sensors require a secure context (HTTPS or localhost) and explicit browser
                    permission. On desktop hardware GPS can be unavailable — use the simulator
                    toggle only for indoor demos.
                  </p>
                </div>
              </section>
            </aside>
          </div>
        ) : (
          <div className="mx-auto max-w-3xl space-y-5">
            <section
              className={[
                'panel relative overflow-hidden p-6 sm:p-7',
                sosActive
                  ? 'border-red-500/25 bg-red-950/20 sos-flash'
                  : 'border-emerald-400/20 bg-emerald-950/10'
              ].join(' ')}
            >
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex items-start gap-3">
                  <span
                    className={[
                      'grid h-12 w-12 shrink-0 place-items-center rounded-2xl ring-1',
                      sosActive
                        ? 'bg-red-500/10 text-red-400 ring-red-500/30'
                        : 'bg-emerald-500/10 text-emerald-400 ring-emerald-400/25'
                    ].join(' ')}
                  >
                    {sosActive ? <ShieldAlert className="h-6 w-6" /> : <Shield className="h-6 w-6" />}
                  </span>
                  <div>
                    <p
                      className={[
                        'text-[10px] font-bold uppercase tracking-[0.18em]',
                        sosActive ? 'text-red-300' : 'text-emerald-300'
                      ].join(' ')}
                    >
                      {statusLabel}
                    </p>
                    <h1 className="mt-1 text-2xl font-bold tracking-tight text-white">
                      {contactName.trim() || guardConfigRef.current.contactName}
                    </h1>
                    <p className="mt-1 text-xs text-zinc-400">
                      {sosActive
                        ? triggerReason || 'Emergency evidence stream active.'
                        : testMode
                          ? 'Test Mode keeps controls visible. The phone is still listening.'
                          : 'Stealth screen active. Double-tap the bottom bar if you need the visible controls.'}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  <span
                    className={[
                      'chip',
                      gpsState === 'locked'
                        ? 'border-emerald-400/20 text-emerald-300'
                        : 'border-amber-400/20 text-amber-300'
                    ].join(' ')}
                  >
                    <MapPin className="h-3 w-3" />
                    {gpsState === 'locked'
                      ? 'GPS locked'
                      : gpsState === 'simulated'
                        ? 'Sim walk'
                        : 'GPS acquiring'}
                  </span>
                  <span
                    className={[
                      'chip',
                      micLive ? 'border-emerald-400/20 text-emerald-300' : 'border-white/10 text-zinc-500'
                    ].join(' ')}
                  >
                    <Mic className="h-3 w-3" />
                    {micLive ? 'Mic live' : micState}
                  </span>
                  <span
                    className={[
                      'chip',
                      speechState === 'listening'
                        ? 'border-emerald-400/20 text-emerald-300'
                        : 'border-white/10 text-zinc-500'
                    ].join(' ')}
                  >
                    <Radio className="h-3 w-3" />
                    {speechState === 'listening' ? 'Listening' : speechState}
                  </span>
                </div>
              </div>

              {sosActive ? (
                <div className="mt-5 grid grid-cols-3 gap-2.5">
                  <div className="stat-tile">
                    <p className="text-[9px] uppercase tracking-[0.16em] text-zinc-500">Packets</p>
                    <p className="mt-1 text-lg font-bold text-white">{packetsSent}</p>
                  </div>
                  <div className="stat-tile">
                    <p className="text-[9px] uppercase tracking-[0.16em] text-zinc-500">Audio clips</p>
                    <p className="mt-1 text-lg font-bold text-white">{clipsSent}</p>
                  </div>
                  <div className="stat-tile">
                    <p className="text-[9px] uppercase tracking-[0.16em] text-zinc-500">Last packet</p>
                    <p className="mt-1 text-xs font-semibold text-zinc-200">
                      {lastPacketAt
                        ? new Date(lastPacketAt).toLocaleTimeString([], { hour12: false })
                        : 'pending'}
                    </p>
                  </div>
                </div>
              ) : null}
            </section>

            <section className="panel p-5 sm:p-6">
              <div className="flex items-center justify-between">
                <h2 className="text-[10px] font-bold uppercase tracking-[0.2em] text-zinc-500">
                  Live microphone
                </h2>
                <span className="font-mono text-[10px] text-zinc-500">
                  {Math.round(audioLevel * 100)}% level
                </span>
              </div>
              <div className="mt-3 h-2.5 overflow-hidden rounded-full bg-white/[0.06]">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-emerald-500 via-emerald-400 to-teal-300 transition-[width] duration-100"
                  style={{ width: `${Math.round(audioLevel * 100)}%` }}
                />
              </div>
              <p className="mt-2 text-[11px] text-zinc-500">{micCopy}</p>

              <div className="mt-4 rounded-xl border border-white/[0.06] bg-black/20 p-3">
                <div className="flex items-center justify-between gap-3 text-[10px] uppercase tracking-[0.14em] text-zinc-500">
                  <span className="inline-flex items-center gap-1.5">
                    <MapPin className="h-3 w-3" />
                    GPS
                  </span>
                  <span className="normal-case tracking-normal text-zinc-300">
                    {gpsData ? formatGps(gpsData) : 'Waiting for fix'}
                  </span>
                </div>
                <div className="mt-2 flex items-center justify-between gap-3 text-[10px] uppercase tracking-[0.14em] text-zinc-500">
                  <span className="inline-flex items-center gap-1.5">
                    <Volume2 className="h-3 w-3" />
                    Speech
                  </span>
                  <span className="normal-case tracking-normal text-zinc-300">{speechCopy}</span>
                </div>
                <div className="mt-2 flex items-center justify-between gap-3 text-[10px] uppercase tracking-[0.14em] text-zinc-500">
                  <span className="inline-flex items-center gap-1.5">
                    <Lock className="h-3 w-3" />
                    Wake lock
                  </span>
                  <span className="normal-case tracking-normal text-zinc-300">{wakeLockState}</span>
                </div>
              </div>
            </section>

            {showControls ? (
              <section className="panel p-5 sm:p-6">
                <h2 className="text-[10px] font-bold uppercase tracking-[0.2em] text-zinc-500">
                  Visible controls
                </h2>
                <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
                  {!sosActive ? (
                    <button
                      type="button"
                      onClick={() => triggerSos('Manual SOS triggered from visible guard controls')}
                      className="btn-danger"
                    >
                      <ShieldAlert className="h-4 w-4" />
                      Trigger SOS manually
                    </button>
                  ) : null}

                  {!testMode ? (
                    <button
                      type="button"
                      onClick={() => {
                        setStealth(true);
                        setUnlocked(false);
                      }}
                      className="btn-ghost"
                    >
                      <EyeOff className="h-4 w-4" />
                      Return to stealth screen
                    </button>
                  ) : null}

                  <button type="button" onClick={disarmGuard} className="btn-ghost sm:col-span-2">
                    <X className="h-4 w-4" />
                    End guard on this device
                  </button>
                </div>
                <p className="mt-3 text-[10px] leading-relaxed text-zinc-600">
                  Manual SOS exists for Test Mode and post-unlock demos. In a real deployment the
                  guardian watches the dashboard on a separate device.
                </p>
              </section>
            ) : null}

            <section className="rounded-2xl border border-white/[0.06] bg-white/[0.02] p-4">
              <div className="flex items-start gap-2.5">
                <Lock className="mt-0.5 h-4 w-4 shrink-0 text-zinc-600" />
                <p className="text-[11px] leading-relaxed text-zinc-500">
                  Secret phrase: <span className="font-mono text-zinc-300">{secretPhrase}</span> ·
                  Speaking it, any panic word, or a sustained scream above the acoustic threshold
                  emits <span className="font-mono text-zinc-400">sos-triggered</span>, then a
                  transcript + GPS + real 3-second audio packet every 3 seconds.
                </p>
              </div>
            </section>
          </div>
        )}
      </main>

      {micLive && armed ? (
        <div className="fixed bottom-4 right-4 z-30 flex items-center gap-2 rounded-full border border-white/10 bg-black/80 px-3 py-2 text-[9px] font-semibold uppercase tracking-[0.18em] text-zinc-500 shadow-xl backdrop-blur">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
          Mic
          <span className="h-1.5 w-16 overflow-hidden rounded-full bg-white/10">
            <span
              className="block h-full rounded-full bg-emerald-400 transition-[width] duration-100"
              style={{ width: `${Math.round(audioLevel * 100)}%` }}
            />
          </span>
        </div>
      ) : null}
    </div>
  );
}

export default Guard;