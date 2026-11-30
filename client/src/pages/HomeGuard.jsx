import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Check,
  Copy,
  Mail,
  MapPin,
  MessageCircle,
  Mic,
  Phone,
  ShieldCheck,
  Square
} from 'lucide-react';
import Logo from '../components/Logo.jsx';
import GradientBackdrop from '../components/GradientBackdrop.jsx';
import { socket } from '../utils/socket.js';

const HELP_TARGET = 5;
const HELP_SEGMENTS = [0, 1, 2, 3, 4];
const CLIP_DURATION_MS = 5000;
const FLUSH_TIMEOUT_MS = 2000;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const NAV_ITEMS = [
  { id: 'home', label: 'home.' },
  { id: 'about', label: 'about us.' },
  { id: 'contact', label: 'contact.' }
];

const ABOUT_STEPS = [
  {
    title: 'Save your guardian',
    body: 'Store the guardian WhatsApp number and optional email once. VoxShield remembers them on this device so you never fill a form again.'
  },
  {
    title: 'Activate voice guard',
    body: 'One tap starts the microphone, high-accuracy GPS and a rolling 5-second audio recorder that always keeps the latest clip ready.'
  },
  {
    title: 'Say “Help” five times',
    body: 'On the fifth “Help”, WhatsApp opens with your live tracker, Google Maps pin and voice evidence while n8n automation alerts the guardian by email.'
  }
];

function digitsOnly(value) {
  return String(value || '').replace(/\D/g, '');
}

function localPhoneDigits(value) {
  return digitsOnly(value).slice(0, 10);
}

function whatsappPhone(value) {
  const digits = digitsOnly(value);
  if (digits.length === 10) return `91${digits}`;
  if (digits.length === 12 && digits.startsWith('91')) return digits;
  return digits;
}

function blobToDataUrl(blob) {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : null);
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(blob);
  });
}

function pickRecorderMime() {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return '';
  }
  return (
    ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find((type) =>
      MediaRecorder.isTypeSupported(type)
    ) || ''
  );
}

export default function HomeGuard() {
  const [phone, setPhone] = useState(() =>
    localPhoneDigits(localStorage.getItem('voxshield_phone') || '')
  );
  const [email, setEmail] = useState(() => localStorage.getItem('voxshield_email') || '');
  const [mode, setMode] = useState('setup');
  const [helpCount, setHelpCount] = useState(0);
  const [position, setPosition] = useState(null);
  const [whatsappUrl, setWhatsappUrl] = useState('');
  const [liveLink, setLiveLink] = useState('');
  const [copied, setCopied] = useState(false);
  const [clipCount, setClipCount] = useState(0);
  const [notice, setNotice] = useState('');
  const [speechError, setSpeechError] = useState('');
  const [heardTranscript, setHeardTranscript] = useState('');
  const [activeSection, setActiveSection] = useState('home');

  const phoneRef = useRef(phone);
  const emailRef = useRef(email);
  const modeRef = useRef('setup');
  const sessionIdRef = useRef('');
  const helpCountRef = useRef(0);
  const helpIndexRef = useRef(new Map());
  const positionRef = useRef(null);
  const latestPreSosClipRef = useRef(null);
  const recorderRef = useRef(null);
  const recordingEnabledRef = useRef(false);
  const clipTimerRef = useRef(null);
  const pendingFlushRef = useRef(null);
  const startClipCycleRef = useRef(null);
  const streamRef = useRef(null);
  const recognitionRef = useRef(null);
  const recognitionStoppedRef = useRef(false);
  const restartTimerRef = useRef(null);
  const isGuardActiveRef = useRef(false);
  const geoWatchRef = useRef(null);
  const geoPollRef = useRef(null);
  const bestLocationRef = useRef(null);
  const wakeLockRef = useRef(null);
  const sosActiveRef = useRef(false);
  const mountedRef = useRef(true);
  const phoneInputRef = useRef(null);
  const guardCardRef = useRef(null);
  const triggerSosRef = useRef(null);

  useEffect(() => {
    phoneRef.current = phone;
  }, [phone]);

  useEffect(() => {
    emailRef.current = email;
  }, [email]);

  useEffect(() => {
    modeRef.current = mode;
  }, [mode]);

  useEffect(() => {
    try {
      localStorage.setItem('voxshield_phone', phone);
      localStorage.setItem('voxshield_email', email.trim());
    } catch (error) {
      /* storage can be unavailable in private modes */
    }
  }, [phone, email]);

  useEffect(() => {
    const sections = NAV_ITEMS.map((item) => document.getElementById(item.id)).filter(Boolean);
    if (!sections.length || typeof IntersectionObserver === 'undefined') return undefined;

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0];
        if (visible && visible.target.id) setActiveSection(visible.target.id);
      },
      { rootMargin: '-40% 0px -45% 0px', threshold: [0, 0.2, 0.6] }
    );

    sections.forEach((section) => observer.observe(section));
    return () => observer.disconnect();
  }, []);

  const registerHelp = useCallback((increment) => {
    if (increment <= 0 || modeRef.current === 'setup' || sosActiveRef.current) return;

    const next = Math.min(HELP_TARGET, helpCountRef.current + increment);
    if (next === helpCountRef.current) return;

    helpCountRef.current = next;
    setHelpCount(next);

    if (next >= HELP_TARGET && triggerSosRef.current) {
      void triggerSosRef.current();
    }
  }, []);

  const makeAudioId = () =>
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : `clip-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  const uploadLiveClip = useCallback((clip) => {
    const sessionId = sessionIdRef.current;
    if (!sessionId || !clip || !clip.dataUrl) return;

    const payload = {
      sessionId,
      audioBase64: clip.dataUrl,
      mimeType: clip.mimeType,
      timestamp: clip.timestamp,
      audioId: makeAudioId()
    };

    socket.emit('audio-chunk', payload);
    fetch(`/api/session/${sessionId}/audio`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      keepalive: true
    })
      .then((response) => {
        if (response.ok) setClipCount((count) => count + 1);
      })
      .catch(() => {
        /* socket.io emission is the primary transport */
      });
  }, []);

  const startClipCycle = useCallback(() => {
    if (!recordingEnabledRef.current || !mountedRef.current) return;
    if (typeof MediaRecorder === 'undefined') return;

    const stream = streamRef.current;
    if (!stream) return;
    if (recorderRef.current && recorderRef.current.state !== 'inactive') return;

    const mimeType = pickRecorderMime();
    let recorder;

    try {
      recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    } catch (error) {
      return;
    }

    recorderRef.current = recorder;
    const chunks = [];

    recorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) chunks.push(event.data);
    };

    recorder.onstop = () => {
      recorder.ondataavailable = null;
      if (recorderRef.current === recorder) recorderRef.current = null;

      window.clearTimeout(clipTimerRef.current);
      clipTimerRef.current = null;

      const blob = new Blob(chunks, { type: recorder.mimeType || mimeType || 'audio/webm' });

      void blobToDataUrl(blob).then((dataUrl) => {
        const clip =
          dataUrl && blob.size > 0
            ? { dataUrl, mimeType: blob.type || 'audio/webm', timestamp: new Date().toISOString() }
            : null;

        const pendingFlush = pendingFlushRef.current;
        if (pendingFlush) {
          pendingFlushRef.current = null;
          pendingFlush(clip);
        } else if (clip) {
          if (sosActiveRef.current) {
            uploadLiveClip(clip);
          } else {
            latestPreSosClipRef.current = clip;
          }
        }

        if (recordingEnabledRef.current && mountedRef.current) {
          startClipCycleRef.current?.();
        }
      });
    };

    try {
      recorder.start();
      clipTimerRef.current = window.setTimeout(() => {
        if (recorder.state === 'recording') {
          try {
            recorder.stop();
          } catch (error) {
            if (recordingEnabledRef.current) startClipCycleRef.current?.();
          }
        }
      }, CLIP_DURATION_MS);
    } catch (error) {
      recorderRef.current = null;
    }
  }, [uploadLiveClip]);

  useEffect(() => {
    startClipCycleRef.current = startClipCycle;
  }, [startClipCycle]);

  const flushCurrentClip = useCallback(() => {
    return new Promise((resolve) => {
      const recorder = recorderRef.current;
      if (!recorder || recorder.state !== 'recording') {
        resolve(null);
        return;
      }

      let settled = false;
      let timer = null;

      const finish = (clip) => {
        if (settled) return;
        settled = true;
        if (timer) window.clearTimeout(timer);
        if (pendingFlushRef.current === finish) pendingFlushRef.current = null;
        resolve(clip);
      };

      timer = window.setTimeout(() => finish(null), FLUSH_TIMEOUT_MS);
      pendingFlushRef.current = finish;

      try {
        recorder.stop();
      } catch (error) {
        finish(null);
      }
    });
  }, []);

  const triggerSos = useCallback(async () => {
    if (sosActiveRef.current || modeRef.current === 'setup') return;
    sosActiveRef.current = true;

    const preSosClip = latestPreSosClipRef.current;
    const triggerClip = await flushCurrentClip();

    const sessionId =
      sessionIdRef.current ||
      (typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : `guard-${Date.now().toString(36)}`);
    sessionIdRef.current = sessionId;

    const loc = positionRef.current || {};
    const hasCoords = typeof loc.lat === 'number' && typeof loc.lng === 'number';
    const timestamp = new Date().toISOString();

    const payload = {
      sessionId,
      phone: whatsappPhone(phoneRef.current),
      parentEmail: emailRef.current.trim(),
      lat: hasCoords ? loc.lat : null,
      lng: hasCoords ? loc.lng : null,
      accuracy: typeof loc.accuracy === 'number' ? loc.accuracy : null,
      timestamp,
      audioBase64: preSosClip ? preSosClip.dataUrl : null,
      audioId: preSosClip ? makeAudioId() : null,
      triggerAudioBase64: triggerClip ? triggerClip.dataUrl : null,
      triggerAudioId: triggerClip ? makeAudioId() : null
    };

    socket.emit('sos-triggered', payload);
    fetch('/api/sos', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      keepalive: true
    }).catch(() => {
      /* socket.io emission is the primary transport */
    });

    const trackerLink = `${window.location.origin}/view/${sessionId}`;
    const mapsUrl = hasCoords ? `https://www.google.com/maps?q=${loc.lat},${loc.lng}` : '';

    const whatsappText = `🚨 *VOXSHIELD EMERGENCY ALERT!*\nI said "Help" 5 times. Open this link immediately for my live moving location & 5-sec voice recording:\n\n📍 *Live Tracker + Audio:* ${trackerLink}${mapsUrl ? `\n🗺️ *Google Maps Pin:* ${mapsUrl}` : ''}`;
    const dispatchUrl = `https://wa.me/${whatsappPhone(phoneRef.current)}?text=${encodeURIComponent(whatsappText)}`;

    setLiveLink(trackerLink);
    setWhatsappUrl(dispatchUrl);
    setClipCount(0);
    modeRef.current = 'sos';
    setMode('sos');

    if (recordingEnabledRef.current) startClipCycleRef.current?.();

    try {
      const opened = window.open(dispatchUrl, '_blank', 'noopener');
      if (!opened) window.location.assign(dispatchUrl);
    } catch (error) {
      window.location.assign(dispatchUrl);
    }
  }, [flushCurrentClip]);

  useEffect(() => {
    triggerSosRef.current = triggerSos;
  }, [triggerSos]);

  const beginSpeech = useCallback(() => {
    const SpeechRecognitionCtor = window.SpeechRecognition || window.webkitSpeechRecognition;
    const isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
    setSpeechError('');

    if (!SpeechRecognitionCtor) {
      setSpeechError(
        'Voice recognition is not supported in this browser. Open VoxShield in Chrome on Android and allow microphone access.'
      );
      return;
    }

    try {
      const recognition = new SpeechRecognitionCtor();
      recognition.continuous = !isMobile;
      recognition.interimResults = true;
      try {
        recognition.lang = 'en-IN';
      } catch (error) {
        recognition.lang = 'en-US';
      }
      recognition.maxAlternatives = 3;

      recognition.onstart = () => {
        helpIndexRef.current.clear();
      };

      recognition.onresult = (event) => {
        const results = event.results;
        if (!results || !isGuardActiveRef.current || recognitionStoppedRef.current) return;

        const transcriptParts = [];
        for (let index = 0; index < results.length; index += 1) {
          const alternative = results[index] && results[index][0];
          if (!alternative || typeof alternative.transcript !== 'string') continue;

          transcriptParts.push(alternative.transcript.trim());
          const matches = alternative.transcript.match(/\b(?:help|hel|held)\b/gi);
          const count = matches ? matches.length : 0;
          const processed = helpIndexRef.current.get(index) || 0;

          if (count > processed) {
            helpIndexRef.current.set(index, count);
            registerHelp(count - processed);
          }
        }
        setHeardTranscript(transcriptParts.join(' ').trim().slice(-120));
      };

      recognition.onerror = (event) => {
        if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
          recognitionStoppedRef.current = true;
          if (restartTimerRef.current) {
            window.clearTimeout(restartTimerRef.current);
            restartTimerRef.current = null;
          }
          setSpeechError(
            'Allow Microphone permission for VoxShield in Chrome settings, then restart Guard to enable voice detection.'
          );
        } else if (event.error === 'network') {
          setSpeechError('Speech recognition needs an internet connection.');
        }
      };

      recognition.onend = () => {
        if (!isGuardActiveRef.current || sosActiveRef.current || recognitionStoppedRef.current) {
          return;
        }
        if (restartTimerRef.current) window.clearTimeout(restartTimerRef.current);
        restartTimerRef.current = window.setTimeout(() => {
          if (!isGuardActiveRef.current || sosActiveRef.current || recognitionStoppedRef.current) {
            return;
          }
          try {
            recognition.start();
          } catch (error) {
            if (error?.name !== 'InvalidStateError') {
              setSpeechError('Voice recognition could not restart. Please restart Guard.');
            }
          }
        }, 250);
      };

      recognitionRef.current = recognition;
      recognitionStoppedRef.current = false;
      recognition.start();
    } catch (error) {
      setSpeechError('Voice recognition could not start on this device.');
    }
  }, [registerHelp]);

  const startGps = useCallback(() => {
    if (!navigator.geolocation) return;

    if (geoWatchRef.current !== null && navigator.geolocation.clearWatch) {
      navigator.geolocation.clearWatch(geoWatchRef.current);
    }
    if (geoPollRef.current !== null) {
      window.clearInterval(geoPollRef.current);
      geoPollRef.current = null;
    }

    const handlePosition = (geo) => {
      if (modeRef.current === 'setup') return;

      const coords = geo.coords || {};
      const lat = Number(coords.latitude);
      const lng = Number(coords.longitude);
      const accuracy = coords.accuracy;

      if (
        !Number.isFinite(lat) ||
        !Number.isFinite(lng) ||
        (lat === 0 && lng === 0) ||
        !Number.isFinite(accuracy) ||
        accuracy < 0
      ) {
        return;
      }

      const loc = {
        lat,
        lng,
        accuracy,
        timestamp: new Date(
          typeof geo.timestamp === 'number' ? geo.timestamp : Date.now()
        ).toISOString()
      };

      if (!bestLocationRef.current || accuracy < bestLocationRef.current.accuracy) {
        bestLocationRef.current = loc;
      }
      if (accuracy > 200) return;

      positionRef.current = loc;
      setPosition(loc);

      if (sosActiveRef.current && sessionIdRef.current) {
        socket.emit('location-update', { sessionId: sessionIdRef.current, ...loc });
        fetch(`/api/session/${sessionIdRef.current}/location`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(loc),
          keepalive: true
        }).catch(() => {
          /* socket.io emission is the primary transport */
        });
      }
    };

    const handlePositionError = () => {
      /* keep the last known fix */
    };
    const options = { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 };

    if (navigator.geolocation.watchPosition) {
      geoWatchRef.current = navigator.geolocation.watchPosition(
        handlePosition,
        handlePositionError,
        options
      );
    }

    if (navigator.geolocation.getCurrentPosition) {
      const pollPosition = () =>
        navigator.geolocation.getCurrentPosition(handlePosition, handlePositionError, options);
      pollPosition();
      geoPollRef.current = window.setInterval(() => {
        if (modeRef.current !== 'setup') pollPosition();
      }, 3000);
    }
  }, []);

  const requestWakeLock = useCallback(async () => {
    try {
      if (
        typeof navigator !== 'undefined' &&
        'wakeLock' in navigator &&
        navigator.wakeLock &&
        typeof navigator.wakeLock.request === 'function'
      ) {
        wakeLockRef.current = await navigator.wakeLock.request('screen');
      }
    } catch (error) {
      /* wake lock is a best-effort enhancement */
    }
  }, []);

  const stopEverything = useCallback(() => {
    isGuardActiveRef.current = false;
    recognitionStoppedRef.current = true;

    if (restartTimerRef.current) {
      window.clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
    }

    const recognition = recognitionRef.current;
    if (recognition) {
      recognition.onend = null;
      try {
        recognition.stop();
      } catch (error) {
        /* already stopped */
      }
      recognitionRef.current = null;
    }

    if (recorderRef.current) {
      try {
        if (recorderRef.current.state !== 'inactive') recorderRef.current.stop();
      } catch (error) {
        /* already stopped */
      }
      recorderRef.current = null;
    }

    recordingEnabledRef.current = false;

    if (clipTimerRef.current) {
      window.clearTimeout(clipTimerRef.current);
      clipTimerRef.current = null;
    }

    if (pendingFlushRef.current) {
      const pendingFlush = pendingFlushRef.current;
      pendingFlushRef.current = null;
      pendingFlush(null);
    }

    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }

    if (geoWatchRef.current !== null && navigator.geolocation && navigator.geolocation.clearWatch) {
      navigator.geolocation.clearWatch(geoWatchRef.current);
      geoWatchRef.current = null;
    }
    if (geoPollRef.current !== null) {
      window.clearInterval(geoPollRef.current);
      geoPollRef.current = null;
    }

    if (wakeLockRef.current) {
      try {
        wakeLockRef.current.release();
      } catch (error) {
        /* already released */
      }
      wakeLockRef.current = null;
    }

    sosActiveRef.current = false;
  }, []);

  const activateGuard = useCallback(async () => {
    const digits = localPhoneDigits(phoneRef.current);
    if (digits.length !== 10) {
      setNotice('Enter a valid 10-digit guardian WhatsApp number (India +91).');
      phoneInputRef.current?.focus();
      return;
    }

    const cleanEmail = emailRef.current.trim();
    if (cleanEmail && !EMAIL_PATTERN.test(cleanEmail)) {
      setNotice('Enter a valid guardian email address or leave it blank.');
      return;
    }

    setNotice('');
    setSpeechError('');
    phoneRef.current = digits;
    setPhone(digits);
    emailRef.current = cleanEmail;

    sessionIdRef.current =
      typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : `guard-${Date.now().toString(36)}`;
    helpCountRef.current = 0;
    setHelpCount(0);
    helpIndexRef.current.clear();
    latestPreSosClipRef.current = null;
    pendingFlushRef.current = null;
    sosActiveRef.current = false;
    isGuardActiveRef.current = true;
    recognitionStoppedRef.current = false;
    setHeardTranscript('');
    bestLocationRef.current = null;
    positionRef.current = null;
    setPosition(null);
    setWhatsappUrl('');
    setLiveLink('');
    setClipCount(0);
    setCopied(false);

    modeRef.current = 'active';
    setMode('active');

    recordingEnabledRef.current = true;

    beginSpeech();

    if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (!mountedRef.current) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        streamRef.current = stream;
        startClipCycle();
      } catch (error) {
        recordingEnabledRef.current = false;
        setNotice('Microphone access is required to record the 5-second pre-SOS voice clip.');
      }
    } else {
      recordingEnabledRef.current = false;
      setNotice('This browser cannot access a microphone.');
    }

    startGps();
    void requestWakeLock();
  }, [beginSpeech, requestWakeLock, startClipCycle, startGps]);

  const stopGuard = useCallback(() => {
    stopEverything();
    modeRef.current = 'setup';
    setMode('setup');
    helpCountRef.current = 0;
    setHelpCount(0);
    setWhatsappUrl('');
    setLiveLink('');
    setClipCount(0);
    setCopied(false);
    setSpeechError('');
    setNotice('Guard stopped. Your guardian contact stays saved on this device.');
  }, [stopEverything]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      stopEverything();
    };
  }, [stopEverything]);

  useEffect(() => {
    if (mode === 'setup') return undefined;
    const handleVisibility = () => {
      if (document.visibilityState === 'visible' && modeRef.current !== 'setup') {
        void requestWakeLock();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, [mode, requestWakeLock]);

  const scrollToSection = useCallback((id) => {
    setActiveSection(id);
    const target = document.getElementById(id);
    if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, []);

  const handleGetStarted = useCallback(() => {
    guardCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    if (modeRef.current === 'setup') {
      window.setTimeout(() => phoneInputRef.current?.focus({ preventScroll: true }), 450);
    }
  }, []);

  const saveContact = useCallback(() => {
    const digits = localPhoneDigits(phoneRef.current);
    if (digits.length !== 10) {
      setNotice('Enter a valid 10-digit guardian WhatsApp number before saving.');
      phoneInputRef.current?.focus();
      return;
    }

    const cleanEmail = emailRef.current.trim();
    if (cleanEmail && !EMAIL_PATTERN.test(cleanEmail)) {
      setNotice('Enter a valid guardian email address or leave it blank.');
      return;
    }

    localStorage.setItem('voxshield_phone', digits);
    localStorage.setItem('voxshield_email', cleanEmail);
    setPhone(digits);
    setEmail(cleanEmail);
    setNotice('Guardian contact saved on this device.');
  }, []);

  const sendTestAlert = useCallback(() => {
    const digits = localPhoneDigits(phoneRef.current);
    if (digits.length !== 10) {
      setNotice('Save a valid guardian WhatsApp number before sending a test alert.');
      phoneInputRef.current?.focus();
      return;
    }

    const text =
      '✅ VoxShield test alert: your guardian WhatsApp contact is connected. You will receive live GPS and voice evidence here if "Help" is said five times.';
    const url = `https://wa.me/${whatsappPhone(digits)}?text=${encodeURIComponent(text)}`;
    window.open(url, '_blank', 'noopener');
  }, []);

  const copyLiveLink = useCallback(async () => {
    if (!liveLink) return;

    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(liveLink);
      } else {
        const textarea = document.createElement('textarea');
        textarea.value = liveLink;
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand('copy');
        document.body.removeChild(textarea);
      }
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    } catch (error) {
      setNotice('Copy failed — long-press the live link to copy it manually.');
    }
  }, [liveLink]);

  const renderGpsPill = () => (
    <div className="rounded-2xl border border-white/20 bg-white/10 px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-semibold text-white/80">
        <span className="inline-flex items-center gap-1.5">
          <MapPin className="h-3.5 w-3.5 text-amber-200" />
          {position ? `GPS Locked • ±${position.accuracy ?? '—'}m` : 'Locating GPS…'}
        </span>
        <span className="font-mono text-[10px] tabular-nums text-white/60">
          {position ? `${position.lat.toFixed(5)}, ${position.lng.toFixed(5)}` : 'Waiting for fix'}
        </span>
      </div>
    </div>
  );

  const renderGuardCard = () => {
    if (mode === 'active') {
      return (
        <div className="glass-card p-6 sm:p-7">
          <div className="flex items-center justify-between gap-3">
            <span className="tag-chip">
              <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-300" />
              Guard active
            </span>
            <span className="text-[10px] font-bold uppercase tracking-[0.22em] text-white/55">
              Listening
            </span>
          </div>

          <div className="mt-6 flex flex-col items-center text-center">
            <div className="radar">
              <span className="radar-ring" />
              <span className="radar-ring radar-ring--delay-1" />
              <span className="radar-ring radar-ring--delay-2" />
              <span className="radar-core" />
            </div>
            <h2 className="mt-4 font-display text-xl font-bold text-white">Voice guard active</h2>
            <p className="mt-1 text-[11px] font-bold uppercase tracking-[0.2em] text-amber-100">
              Listening only for “Help”
            </p>
            <p className="mt-2 max-w-xs text-xs leading-5 text-white/65">
              Say “Help” five times, one after another. Background noise, shouting and other words are
              ignored.
            </p>
          </div>

          <div className="mt-5">{renderGpsPill()}</div>

          <div className="mt-5">
            <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-[0.18em] text-white/65">
              <span>“Help” spoken</span>
              <span className="tabular-nums text-white">
                {helpCount} / {HELP_TARGET}
              </span>
            </div>
            <div className="mt-2 flex gap-2">
              {HELP_SEGMENTS.map((segment) => (
                <span
                  key={segment}
                  className={`help-seg ${segment < helpCount ? 'help-seg--on' : ''}`}
                />
              ))}
            </div>
            <p className="mt-2 text-center text-[10px] uppercase tracking-[0.22em] text-white/40">
              {heardTranscript
                ? `Heard: ${heardTranscript}`
                : 'Segments light only when “Help” is spoken'}
            </p>
          </div>

          {speechError ? (
            <p className="mt-4 rounded-xl border border-amber-200/40 bg-amber-100/15 px-3 py-2 text-xs leading-5 text-amber-50">
              {speechError}
            </p>
          ) : null}

          {notice ? (
            <p className="mt-4 rounded-xl border border-amber-200/40 bg-amber-100/15 px-3 py-2 text-xs leading-5 text-amber-50">
              {notice}
            </p>
          ) : null}

          <button type="button" onClick={stopGuard} className="btn-pill btn-glass mt-5 w-full">
            <Square className="h-4 w-4" />
            Stop Guard
          </button>
        </div>
      );
    }

    if (mode === 'sos') {
      return (
        <div className="glass-card border-[#ffd7a1]/60 p-6 sm:p-7">
          <div className="flex items-center justify-between gap-3">
            <span className="tag-chip border-red-200/40 bg-[#7f1d1d]/60 text-white sos-flash">
              <span className="h-2 w-2 animate-pulse rounded-full bg-red-300" />
              SOS triggered
            </span>
            <span className="text-[10px] font-bold uppercase tracking-[0.22em] text-white/60">
              {helpCount} / {HELP_TARGET}
            </span>
          </div>

          <h2 className="mt-4 font-display text-2xl font-bold text-white">Guardian alerted</h2>
          <p className="mt-1 text-xs leading-5 text-white/75">
            Live moving GPS and 5-second voice clips keep streaming in the background.
            {clipCount > 0
              ? ` ${clipCount} live clip${clipCount === 1 ? '' : 's'} sent since the trigger.`
              : ' The first live clip will arrive in a few seconds.'}
          </p>

          <div className="mt-4 rounded-2xl border border-white/25 bg-[#3b1538]/35 px-4 py-3">
            <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-white/55">
              Live tracker link
            </p>
            <p className="mt-1 break-all text-xs font-medium text-white/90">
              {liveLink || 'Building live link…'}
            </p>
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <a
              href={whatsappUrl || '#'}
              target="_blank"
              rel="noreferrer"
              onClick={(event) => {
                if (!whatsappUrl) event.preventDefault();
              }}
              className="btn-pill btn-green w-full"
            >
              <MessageCircle className="h-4 w-4" />
              Send Live Link on WhatsApp
            </a>
            <button type="button" onClick={copyLiveLink} className="btn-pill btn-glass w-full">
              {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
              {copied ? 'Copied!' : 'Copy Live Link'}
            </button>
          </div>

          <div className="mt-4">{renderGpsPill()}</div>

          <div className="mt-4 flex gap-2">
            {HELP_SEGMENTS.map((segment) => (
              <span key={segment} className="help-seg help-seg--on" />
            ))}
          </div>

          <button type="button" onClick={stopGuard} className="btn-pill btn-glass mt-4 w-full">
            <Square className="h-4 w-4" />
            Stop Guard
          </button>
        </div>
      );
    }

    return (
      <div className="glass-card p-6 sm:p-7">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-[0.28em] text-white/60">
              Guard setup
            </p>
            <h2 className="mt-1 font-display text-2xl font-bold text-white">
              Your voice is the trigger.
            </h2>
          </div>
          <span className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-white/25 bg-white/15 text-white">
            <ShieldCheck className="h-5 w-5" />
          </span>
        </div>

        <div className="mt-5 space-y-4">
          <label className="block">
            <span className="mb-1.5 block text-[11px] font-bold uppercase tracking-[0.16em] text-white/70">
              Guardian WhatsApp number
            </span>
            <div className="flex items-center overflow-hidden rounded-2xl border border-white/25 bg-white/10 focus-within:border-white/60 focus-within:ring-2 focus-within:ring-white/20">
              <span className="border-r border-white/20 px-4 py-3 text-sm font-bold text-white/80">
                +91
              </span>
              <input
                ref={phoneInputRef}
                type="tel"
                inputMode="numeric"
                autoComplete="tel"
                maxLength={10}
                value={phone}
                onChange={(event) => setPhone(localPhoneDigits(event.target.value))}
                placeholder="98765 43210"
                className="w-full bg-transparent px-4 py-3 text-sm text-white outline-none placeholder:text-white/45"
                aria-label="Guardian WhatsApp number"
              />
            </div>
          </label>

          <label className="block">
            <span className="mb-1.5 block text-[11px] font-bold uppercase tracking-[0.16em] text-white/70">
              Guardian email{' '}
              <span className="font-semibold normal-case tracking-normal text-white/45">
                (optional · n8n email alerts)
              </span>
            </span>
            <div className="flex items-center overflow-hidden rounded-2xl border border-white/25 bg-white/10 focus-within:border-white/60 focus-within:ring-2 focus-within:ring-white/20">
              <Mail className="ml-4 h-4 w-4 shrink-0 text-white/60" />
              <input
                type="email"
                autoComplete="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="guardian@example.com"
                className="w-full bg-transparent px-3 py-3 text-sm text-white outline-none placeholder:text-white/45"
                aria-label="Guardian email address"
              />
            </div>
          </label>
        </div>

        <button type="button" onClick={activateGuard} className="btn-pill btn-cta mt-5 w-full">
          <Mic className="h-4 w-4" />
          Activate Voice Guard
        </button>
        <p className="mt-3 text-center text-[11px] leading-5 text-white/60">
          Microphone, high-accuracy GPS and speech recognition start together. Only the word “Help”
          counts.
        </p>

        {notice ? (
          <p className="mt-3 rounded-xl border border-amber-200/40 bg-amber-100/15 px-3 py-2 text-xs leading-5 text-amber-50">
            {notice}
          </p>
        ) : null}

        <div className="mt-5 grid grid-cols-3 gap-2 text-center">
          {[
            ['5×', '“Help” trigger'],
            ['LIVE', 'GPS trail'],
            ['5s', 'voice clips']
          ].map(([value, label]) => (
            <div key={label} className="rounded-2xl border border-white/15 bg-white/[0.07] px-2 py-3">
              <p className="font-display text-lg font-bold text-white">{value}</p>
              <p className="mt-0.5 text-[9px] font-semibold uppercase tracking-[0.12em] text-white/55">
                {label}
              </p>
            </div>
          ))}
        </div>
      </div>
    );
  };

  return (
    <div className="relative min-h-[100dvh] overflow-x-hidden">
      <GradientBackdrop />

      <header className="relative z-20 mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-4 px-5 py-5 sm:px-8">
        <button
          type="button"
          onClick={() => scrollToSection('home')}
          className="text-left"
          aria-label="VoxShield home"
        >
          <Logo />
        </button>

        <nav className="flex items-center gap-1 sm:gap-2" aria-label="Primary">
          {NAV_ITEMS.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => scrollToSection(item.id)}
              className={`nav-link ${activeSection === item.id ? 'nav-link-active' : ''}`}
            >
              {item.label}
            </button>
          ))}
        </nav>
      </header>

      <main className="relative z-10">
        <section
          id="home"
          className="mx-auto grid w-full max-w-6xl items-center gap-12 px-5 pb-20 pt-6 sm:px-8 lg:grid-cols-[1.05fr_0.95fr] lg:gap-10 lg:pb-28"
        >
          <div className="relative">
            <p className="mb-4 inline-flex items-center gap-2 rounded-full border border-white/25 bg-white/10 px-3 py-1 text-[10px] font-bold uppercase tracking-[0.24em] text-white/80">
              <span className="h-1.5 w-1.5 rounded-full bg-amber-200" />
              Hands-free emergency guard
            </p>

            <h1 className="font-display text-5xl font-bold uppercase leading-[0.95] tracking-tight text-white sm:text-6xl lg:text-7xl">
              Vox Shield
            </h1>
            <p className="font-script mt-1 text-4xl leading-tight text-white/90 sm:text-5xl">
              voice guard
            </p>

            <p className="mt-6 max-w-xl text-sm leading-7 text-white/85 sm:text-base">
              Hands-free voice-activated emergency protection. Set your trusted guardian WhatsApp
              contact once, activate Guard Mode, and simply say “Help” five times to instantly send
              your live moving GPS location and voice recordings on WhatsApp.
            </p>

            <div className="mt-7 h-px w-full max-w-sm bg-white/60" />

            <div className="mt-7 flex flex-wrap items-center gap-4">
              <button type="button" onClick={handleGetStarted} className="btn-pill btn-cta">
                Get Started
                <ArrowRight className="h-4 w-4" />
              </button>
              <span className="text-xs font-medium text-white/70">
                No login. No forms. Just your voice.
              </span>
            </div>

            <div className="mt-10 flex items-center gap-8" aria-hidden="true">
              <div className="grid grid-cols-2 gap-2">
                {[0, 1, 2, 3].map((dot) => (
                  <span key={dot} className="h-2 w-2 rounded-full bg-white/80" />
                ))}
              </div>
              <div className="flex items-center gap-3">
                <span className="h-7 w-7 rounded-full border border-white/50" />
                <span className="h-10 w-10 rounded-full border border-white/40" />
                <span className="h-5 w-5 rounded-full border border-white/60" />
              </div>
            </div>
          </div>

          <div className="relative">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 -right-6 -top-8 hidden sm:block"
            >
              <div className="absolute right-1 top-0 flex flex-col items-center gap-2 text-lg font-light leading-none text-white/55">
                <span>+</span>
                <span>+</span>
                <span>+</span>
                <span>+</span>
              </div>
              <div className="absolute left-0 top-24 h-1.5 w-28 rounded-full bg-gradient-to-r from-amber-200 via-white/70 to-transparent" />
              <div className="absolute -left-7 bottom-14 flex flex-col items-center gap-3">
                <span className="h-7 w-7 rounded-md border border-white/50" />
                <span className="h-0 w-0 border-x-[13px] border-b-[22px] border-x-transparent border-b-white/40" />
                <span className="h-8 w-8 rounded-full border border-white/50" />
              </div>
            </div>

            <div ref={guardCardRef} className="relative z-10">
              {renderGuardCard()}
            </div>
          </div>
        </section>

        <section id="about" className="mx-auto w-full max-w-6xl px-5 pb-20 sm:px-8">
          <div className="glass-card p-6 sm:p-10">
            <div className="max-w-2xl">
              <p className="text-[10px] font-bold uppercase tracking-[0.3em] text-white/60">
                about us.
              </p>
              <h2 className="mt-2 font-display text-3xl font-bold text-white sm:text-4xl">
                Protection that listens for one word.
              </h2>
              <p className="mt-3 text-sm leading-7 text-white/80">
                VoxShield turns your phone into a hands-free emergency alarm. No panic buttons, no
                lock-screen fumbling — just a guardian contact, an active guard, and five clear words.
              </p>
            </div>

            <div className="mt-8 grid gap-4 md:grid-cols-3">
              {ABOUT_STEPS.map((step, index) => (
                <div
                  key={step.title}
                  className="rounded-2xl border border-white/20 bg-white/10 p-5 backdrop-blur"
                >
                  <span className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-white text-sm font-bold text-[#B81D43]">
                    {index + 1}
                  </span>
                  <h3 className="mt-3 font-display text-base font-bold text-white">{step.title}</h3>
                  <p className="mt-1.5 text-xs leading-6 text-white/75">{step.body}</p>
                </div>
              ))}
            </div>

            <div className="mt-6 flex flex-wrap items-center gap-3 text-[11px] font-semibold text-white/65">
              <span className="tag-chip">Speech-only trigger</span>
              <span className="tag-chip">Real high-accuracy GPS</span>
              <span className="tag-chip">WhatsApp + n8n dispatch</span>
            </div>
          </div>
        </section>

        <section id="contact" className="mx-auto w-full max-w-6xl px-5 pb-20 sm:px-8">
          <div className="glass-card p-6 sm:p-10">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-[0.3em] text-white/60">
                  contact.
                </p>
                <h2 className="mt-2 font-display text-3xl font-bold text-white sm:text-4xl">
                  Your guardian channel.
                </h2>
                <p className="mt-2 max-w-xl text-sm leading-7 text-white/80">
                  These are the contacts that receive the live tracker and voice evidence. Edit them
                  any time — changes save on this device instantly.
                </p>
              </div>
              <span className="tag-chip">Saved locally</span>
            </div>

            <div className="mt-7 grid gap-4 lg:grid-cols-[1fr_1fr_auto] lg:items-end">
              <label className="block">
                <span className="mb-1.5 block text-[11px] font-bold uppercase tracking-[0.16em] text-white/70">
                  Guardian WhatsApp
                </span>
                <div className="flex items-center overflow-hidden rounded-2xl border border-white/25 bg-white/10 focus-within:border-white/60 focus-within:ring-2 focus-within:ring-white/20">
                  <span className="border-r border-white/20 px-4 py-3 text-sm font-bold text-white/80">
                    +91
                  </span>
                  <input
                    type="tel"
                    inputMode="numeric"
                    autoComplete="tel"
                    maxLength={10}
                    value={phone}
                    onChange={(event) => setPhone(localPhoneDigits(event.target.value))}
                    placeholder="98765 43210"
                    className="w-full bg-transparent px-4 py-3 text-sm text-white outline-none placeholder:text-white/45"
                    aria-label="Guardian WhatsApp number"
                  />
                </div>
              </label>

              <label className="block">
                <span className="mb-1.5 block text-[11px] font-bold uppercase tracking-[0.16em] text-white/70">
                  Guardian email
                </span>
                <div className="flex items-center overflow-hidden rounded-2xl border border-white/25 bg-white/10 focus-within:border-white/60 focus-within:ring-2 focus-within:ring-white/20">
                  <Mail className="ml-4 h-4 w-4 shrink-0 text-white/60" />
                  <input
                    type="email"
                    autoComplete="email"
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    placeholder="guardian@example.com"
                    className="w-full bg-transparent px-3 py-3 text-sm text-white outline-none placeholder:text-white/45"
                    aria-label="Guardian email address"
                  />
                </div>
              </label>

              <div className="flex flex-col gap-3 sm:flex-row lg:flex-col">
                <button type="button" onClick={saveContact} className="btn-pill btn-cta whitespace-nowrap">
                  Save Contact
                </button>
                <button type="button" onClick={sendTestAlert} className="btn-pill btn-green whitespace-nowrap">
                  <MessageCircle className="h-4 w-4" />
                  Test WhatsApp Alert
                </button>
              </div>
            </div>

            <div className="mt-5 flex flex-wrap items-center gap-x-6 gap-y-2 text-[11px] font-medium text-white/65">
              <span className="inline-flex items-center gap-1.5">
                <Phone className="h-3.5 w-3.5 text-amber-200" />
                {phone ? `+91 ${phone}` : 'No WhatsApp number saved yet'}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Mail className="h-3.5 w-3.5 text-amber-200" />
                {email.trim() || 'No email saved yet'}
              </span>
            </div>

            {notice ? (
              <p className="mt-4 rounded-xl border border-white/20 bg-white/10 px-3 py-2 text-xs leading-5 text-white/80">
                {notice}
              </p>
            ) : null}
          </div>
        </section>
      </main>

      <footer className="relative z-10 border-t border-white/15 bg-[#3b1538]/25">
        <div className="mx-auto flex w-full max-w-6xl flex-col items-start justify-between gap-4 px-5 py-6 sm:flex-row sm:items-center sm:px-8">
          <Logo compact />
          <p className="text-[11px] leading-5 text-white/60">
            Voice-triggered emergency evidence · GPS + 5-second audio · WhatsApp + n8n automation
          </p>
        </div>
      </footer>
    </div>
  );
}
