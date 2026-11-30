import { useCallback, useEffect, useRef, useState } from 'react';
import { ShieldAlert } from 'lucide-react';
import { socket } from '../utils/socket.js';

const PHONE_STORAGE_KEY = 'voxshield_phone';
const SHOUT_TARGET = 5;
const SHOUT_RMS_THRESHOLD = 0.16;
const SHOUT_COOLDOWN_MS = 600;
const SPEECH_COOLDOWN_MS = 1500;
const AUDIO_CHUNK_MS = 5000;
const SPEECH_TRIGGERS = ['bachao', 'help'];
const WHATSAPP_PREFIX = '🚨 EMERGENCY! Please open this link immediately to see my live location & voice recording:\n';

function readSavedPhone() {
  try {
    return localStorage.getItem(PHONE_STORAGE_KEY) || '';
  } catch (error) {
    return '';
  }
}

function savePhone(value) {
  try {
    localStorage.setItem(PHONE_STORAGE_KEY, value);
  } catch (error) {
    /* storage unavailable — the number still works for this session */
  }
}

function sanitizePhone(value) {
  let digits = String(value || '').replace(/\D/g, '');

  if (digits.length > 10) {
    if (digits.startsWith('91') && digits.length === 12) {
      digits = digits.slice(2);
    } else if (digits.startsWith('0') && digits.length === 11) {
      digits = digits.slice(1);
    } else {
      digits = digits.slice(-10);
    }
  }

  return digits.slice(0, 10);
}

function generateSessionId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `sess-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('Unable to read audio chunk'));
    reader.readAsDataURL(blob);
  });
}

function pickRecorderMime() {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'];

  for (const candidate of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(candidate)) return candidate;
    } catch (error) {
      /* try the next candidate */
    }
  }

  return '';
}

export default function HomeGuard() {
  const [phone, setPhone] = useState(readSavedPhone);
  const [activated, setActivated] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState('');
  const [now, setNow] = useState(() => new Date());
  const [whatsappLink, setWhatsappLink] = useState('');

  const phoneRef = useRef(phone);
  const startingRef = useRef(false);
  const activatedRef = useRef(false);
  const triggeredRef = useRef(false);
  const sessionIdRef = useRef('');
  const gpsRef = useRef(null);
  const watchIdRef = useRef(null);
  const streamRef = useRef(null);
  const audioContextRef = useRef(null);
  const analyserRef = useRef(null);
  const rafRef = useRef(0);
  const recorderRef = useRef(null);
  const lastChunkRef = useRef('');
  const shoutCountRef = useRef(0);
  const lastShoutAtRef = useRef(0);
  const lastSpeechShoutAtRef = useRef(0);
  const recognitionRef = useRef(null);
  const recognitionStoppedRef = useRef(true);
  const recognitionRestartRef = useRef(0);
  const locationIntervalRef = useRef(0);
  const wakeLockRef = useRef(null);

  const emitLocationPing = useCallback((sessionId) => {
    const gps = gpsRef.current;
    if (!sessionId || !gps) return;

    socket.emit('location-ping', {
      sessionId,
      lat: gps.lat,
      lng: gps.lng,
      timestamp: new Date().toISOString()
    });
  }, []);

  const triggerSos = useCallback(() => {
    if (triggeredRef.current) return;
    triggeredRef.current = true;

    const sessionId = generateSessionId();
    sessionIdRef.current = sessionId;

    const gps = gpsRef.current;
    const payload = {
      sessionId,
      phone: phoneRef.current,
      lat: gps ? gps.lat : null,
      lng: gps ? gps.lng : null,
      audioBase64: lastChunkRef.current || '',
      timestamp: new Date().toISOString()
    };

    socket.emit('sos-triggered', payload);

    fetch('/api/sos', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      keepalive: true
    }).catch(() => {
      /* socket.io emission remains the primary transport */
    });

    locationIntervalRef.current = window.setInterval(
      () => emitLocationPing(sessionIdRef.current),
      5000
    );

    if (recorderRef.current && recorderRef.current.state === 'recording') {
      try {
        recorderRef.current.requestData();
      } catch (error) {
        /* the next 5-second chunk will still stream once captured */
      }
    }

    const liveLink = `${window.location.origin}/view/${sessionId}`;
    const message = WHATSAPP_PREFIX + liveLink;

    setWhatsappLink(
      `https://wa.me/91${phoneRef.current}?text=${encodeURIComponent(message)}`
    );
  }, [emitLocationPing]);

  const registerShout = useCallback(
    (source) => {
      if (!activatedRef.current || triggeredRef.current) return;

      const nowStamp = Date.now();
      const lastStamp =
        source === 'speech' ? lastSpeechShoutAtRef.current : lastShoutAtRef.current;
      const cooldown = source === 'speech' ? SPEECH_COOLDOWN_MS : SHOUT_COOLDOWN_MS;

      if (nowStamp - lastStamp < cooldown) return;

      if (source === 'speech') {
        lastSpeechShoutAtRef.current = nowStamp;
      } else {
        lastShoutAtRef.current = nowStamp;
      }

      shoutCountRef.current += 1;

      if (shoutCountRef.current >= SHOUT_TARGET) triggerSos();
    },
    [triggerSos]
  );

  const startVolumeMonitor = useCallback(
    (stream) => {
      const AudioContextCtor = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextCtor) return;

      try {
        const context = new AudioContextCtor();
        audioContextRef.current = context;
        context.resume().catch(() => {
          /* Chrome may keep it suspended until the next gesture */
        });

        const source = context.createMediaStreamSource(stream);
        const analyser = context.createAnalyser();
        analyser.fftSize = 512;
        analyser.smoothingTimeConstant = 0.2;
        source.connect(analyser);
        analyserRef.current = analyser;

        const samples = new Float32Array(analyser.fftSize);

        const tick = () => {
          if (!activatedRef.current) return;

          analyser.getFloatTimeDomainData(samples);
          let sum = 0;
          for (let index = 0; index < samples.length; index += 1) {
            sum += samples[index] * samples[index];
          }
          const rms = Math.sqrt(sum / samples.length);

          if (rms > SHOUT_RMS_THRESHOLD) registerShout('volume');

          rafRef.current = requestAnimationFrame(tick);
        };

        rafRef.current = requestAnimationFrame(tick);
      } catch (error) {
        /* AnalyserNode unavailable — speech recognition still counts shouts */
      }
    },
    [registerShout]
  );

  const startRecorder = useCallback((stream) => {
    if (typeof MediaRecorder === 'undefined') return;

    const mimeType = pickRecorderMime();
    let recorder;

    try {
      recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    } catch (error) {
      return;
    }

    recorderRef.current = recorder;

    recorder.ondataavailable = async (event) => {
      const blob = event.data;
      if (!blob || !blob.size) return;

      try {
        const dataUrl = await blobToDataUrl(blob);
        lastChunkRef.current = dataUrl;

        if (triggeredRef.current && sessionIdRef.current) {
          socket.emit('audio-clip', {
            sessionId: sessionIdRef.current,
            audioBase64: dataUrl,
            timestamp: new Date().toISOString()
          });
        }
      } catch (error) {
        /* skip an unreadable chunk and keep recording */
      }
    };

    try {
      recorder.start(AUDIO_CHUNK_MS);
    } catch (error) {
      recorderRef.current = null;
    }
  }, []);

  const startSpeechRecognition = useCallback(() => {
    const RecognitionCtor = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!RecognitionCtor) return;

    const recognition = new RecognitionCtor();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = 'hi-IN';

    recognition.onresult = (event) => {
      let transcript = '';
      for (let index = event.resultIndex; index < event.results.length; index += 1) {
        transcript += event.results[index][0].transcript;
      }

      const normalized = transcript
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s]/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim();

      if (SPEECH_TRIGGERS.some((word) => normalized.includes(word))) {
        registerShout('speech');
      }
    };

    recognition.onend = () => {
      if (recognitionStoppedRef.current || !activatedRef.current) return;

      recognitionRestartRef.current = window.setTimeout(() => {
        if (recognitionStoppedRef.current || !activatedRef.current) return;
        try {
          recognition.start();
        } catch (error) {
          /* start() raced with an automatic restart */
        }
      }, 250);
    };

    recognition.onerror = (event) => {
      if (event && (event.error === 'not-allowed' || event.error === 'service-not-allowed')) {
        recognitionStoppedRef.current = true;
      }
    };

    recognitionRef.current = recognition;
    recognitionStoppedRef.current = false;

    try {
      recognition.start();
    } catch (error) {
      /* start() can throw if called twice in the same tick */
    }
  }, [registerShout]);

  const startGpsWatch = useCallback(() => {
    if (!navigator.geolocation) return;

    watchIdRef.current = navigator.geolocation.watchPosition(
      (position) => {
        const lat = position.coords.latitude;
        const lng = position.coords.longitude;

        if (lat === 0 && lng === 0) return;

        gpsRef.current = {
          lat,
          lng,
          accuracy: position.coords.accuracy
        };

        if (triggeredRef.current && sessionIdRef.current) {
          emitLocationPing(sessionIdRef.current);
        }
      },
      () => {
        /* stay armed without coordinates until the browser grants GPS */
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
    );
  }, [emitLocationPing]);

  const requestWakeLock = useCallback(async () => {
    if (!('wakeLock' in navigator) || wakeLockRef.current) return;

    try {
      const sentinel = await navigator.wakeLock.request('screen');
      wakeLockRef.current = sentinel;
      sentinel.addEventListener('release', () => {
        wakeLockRef.current = null;
      });
    } catch (error) {
      /* wake lock is best effort */
    }
  }, []);

  const stopSensors = useCallback(() => {
    activatedRef.current = false;
    recognitionStoppedRef.current = true;
    window.clearTimeout(recognitionRestartRef.current);
    recognitionRestartRef.current = 0;

    if (recognitionRef.current) {
      const recognition = recognitionRef.current;
      recognitionRef.current = null;
      recognition.onend = null;
      recognition.onresult = null;
      recognition.onerror = null;
      try {
        recognition.stop();
      } catch (error) {
        /* already stopped */
      }
    }

    cancelAnimationFrame(rafRef.current);
    rafRef.current = 0;

    window.clearInterval(locationIntervalRef.current);
    locationIntervalRef.current = 0;

    if (recorderRef.current) {
      const recorder = recorderRef.current;
      recorderRef.current = null;
      recorder.ondataavailable = null;
      try {
        if (recorder.state !== 'inactive') recorder.stop();
      } catch (error) {
        /* already inactive */
      }
    }

    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }

    if (analyserRef.current) {
      try {
        analyserRef.current.disconnect();
      } catch (error) {
        /* already disconnected */
      }
      analyserRef.current = null;
    }

    if (audioContextRef.current) {
      const context = audioContextRef.current;
      audioContextRef.current = null;
      try {
        context.close();
      } catch (error) {
        /* already closed */
      }
    }

    if (watchIdRef.current !== null) {
      try {
        navigator.geolocation.clearWatch(watchIdRef.current);
      } catch (error) {
        /* watch already cleared */
      }
      watchIdRef.current = null;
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
  }, []);

  const handleExit = useCallback(() => {
    stopSensors();
    shoutCountRef.current = 0;
    lastShoutAtRef.current = 0;
    lastSpeechShoutAtRef.current = 0;
    triggeredRef.current = false;
    sessionIdRef.current = '';
    lastChunkRef.current = '';
    startingRef.current = false;
    setWhatsappLink('');
    setActivated(false);
    setStarting(false);
    setError('');
  }, [stopSensors]);

  const handleActivate = async (event) => {
    event.preventDefault();
    if (activatedRef.current || startingRef.current) return;

    const digits = sanitizePhone(phone);
    if (digits.length !== 10) {
      setError('Enter a 10-digit WhatsApp number.');
      return;
    }

    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      setError('This browser cannot capture the microphone. Try Chrome on Android.');
      return;
    }

    setError('');
    startingRef.current = true;
    setStarting(true);

    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (error) {
      startingRef.current = false;
      setStarting(false);
      setError('Microphone permission is required to detect shouts. Allow the mic and tap again.');
      return;
    }

    startingRef.current = false;
    streamRef.current = stream;
    phoneRef.current = digits;
    savePhone(digits);

    shoutCountRef.current = 0;
    lastShoutAtRef.current = 0;
    lastSpeechShoutAtRef.current = 0;
    triggeredRef.current = false;
    sessionIdRef.current = '';
    lastChunkRef.current = '';
    activatedRef.current = true;

    setWhatsappLink('');
    setNow(new Date());
    setStarting(false);
    setActivated(true);

    startVolumeMonitor(stream);
    startRecorder(stream);
    startSpeechRecognition();
    startGpsWatch();
    requestWakeLock();
  };

  useEffect(() => {
    if (!activated) return undefined;

    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, [activated]);

  useEffect(() => {
    if (!activated) return undefined;

    const handleVisibility = () => {
      if (document.visibilityState === 'visible' && activatedRef.current) {
        requestWakeLock();
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, [activated, requestWakeLock]);

  useEffect(() => () => stopSensors(), [stopSensors]);

  if (activated) {
    return (
      <div
        className="fixed inset-0 z-[999] flex flex-col items-center justify-center bg-black"
        aria-label="VoxShield stealth guard"
      >
        <span className="stealth-clock text-6xl font-extralight text-[#3f3f46] sm:text-7xl">
          {now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })}
        </span>
        <p className="mt-4 text-[10px] uppercase tracking-[0.34em] text-[#27272a]">
          {now.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })}
        </p>

        {whatsappLink ? (
          <a
            href={whatsappLink}
            target="_blank"
            rel="noreferrer"
            aria-label="Open WhatsApp fallback with the live evidence link"
            className="absolute bottom-16 rounded-lg px-4 py-2 text-[9px] uppercase tracking-[0.26em] text-[#7f1d1d] underline underline-offset-4 transition hover:text-[#b91c1c] focus-visible:text-[#b91c1c] focus-visible:outline-none"
          >
            WhatsApp fallback
          </a>
        ) : null}

        <button
          type="button"
          onClick={handleExit}
          className="absolute bottom-4 rounded-lg px-6 py-3 text-[9px] uppercase tracking-[0.3em] text-[#1f2937] transition hover:text-[#3f3f46] focus-visible:text-[#3f3f46] focus-visible:outline-none"
        >
          Exit
        </button>
      </div>
    );
  }

  return (
    <main className="flex min-h-[100dvh] flex-col items-center justify-center px-5">
      <form onSubmit={handleActivate} className="w-full max-w-sm space-y-4">
        <div className="flex items-center overflow-hidden rounded-2xl border border-white/10 bg-black/40 transition focus-within:border-emerald-400/60 focus-within:ring-2 focus-within:ring-emerald-400/20">
          <span className="pl-4 pr-2 text-base font-semibold text-zinc-400">+91</span>
          <input
            id="whatsapp-number"
            aria-label="Emergency WhatsApp number"
            type="tel"
            inputMode="numeric"
            autoComplete="tel-national"
            value={phone}
            onChange={(event) => {
              const digits = sanitizePhone(event.target.value);
              setPhone(digits);
              savePhone(digits);
              if (error) setError('');
            }}
            placeholder="98765 43210"
            maxLength={10}
            className="w-full bg-transparent py-4 pr-4 text-lg tracking-wide text-white outline-none placeholder:text-zinc-600"
          />
        </div>

        {error ? (
          <p role="alert" className="px-1 text-xs leading-relaxed text-red-300">
            {error}
          </p>
        ) : null}

        <button
          type="submit"
          disabled={starting}
          className="btn-danger w-full py-5 text-base uppercase tracking-[0.14em] disabled:cursor-wait"
        >
          <ShieldAlert className="h-5 w-5" />
          {starting ? 'Starting…' : 'Activate Guard'}
        </button>
      </form>
    </main>
  );
}
