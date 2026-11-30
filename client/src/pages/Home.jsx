import {
  Activity,
  ArrowRight,
  AudioLines,
  Check,
  EyeOff,
  KeyRound,
  MapPin,
  Mic,
  Radio,
  Shield,
  ShieldAlert,
  Satellite,
  Users
} from 'lucide-react';

const GUARD_FEATURES = [
  { icon: MapPin, label: 'Real hardware GPS' },
  { icon: Mic, label: 'Hinglish speech trigger' },
  { icon: AudioLines, label: '3-second audio + transcript packets' },
  { icon: EyeOff, label: 'Stealth black screen + wake lock' }
];

const DASHBOARD_FEATURES = [
  { icon: Satellite, label: 'Live OpenStreetMap position + path' },
  { icon: Activity, label: 'Danger-keyword transcript feed' },
  { icon: KeyRound, label: 'Secret phrase + contact identity' },
  { icon: ShieldAlert, label: 'Anti-destruction evidence vault' }
];

function Home({ navigate }) {
  const go = (path) => (event) => {
    event.preventDefault();
    navigate(path);
  };

  return (
    <div className="relative min-h-screen overflow-hidden">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-[520px] bg-[radial-gradient(60%_60%_at_50%_0%,rgba(16,185,129,0.12),transparent_70%)]"
      />

      <header className="relative mx-auto flex w-full max-w-6xl items-center justify-between px-5 py-6 sm:px-8">
        <a href="/" onClick={go('/')} className="flex items-center gap-3">
          <span className="grid h-10 w-10 place-items-center rounded-xl bg-emerald-500/15 ring-1 ring-emerald-400/30">
            <Shield className="h-5 w-5 text-emerald-400" />
          </span>
          <span>
            <span className="block text-sm font-bold tracking-tight text-white">VoxShield</span>
            <span className="block text-[10px] uppercase tracking-[0.22em] text-zinc-500">
              Voice-first safety
            </span>
          </span>
        </a>

        <nav className="flex items-center gap-1">
          <a href="/guard" onClick={go('/guard')} className="nav-link">
            <Mic className="h-3.5 w-3.5" />
            Guard
          </a>
          <a href="/dashboard" onClick={go('/dashboard')} className="nav-link">
            <Activity className="h-3.5 w-3.5" />
            Dashboard
          </a>
        </nav>
      </header>

      <main className="relative mx-auto w-full max-w-6xl px-5 pb-16 sm:px-8">
        <section className="mx-auto max-w-3xl pb-12 pt-8 text-center sm:pt-14">
          <span className="chip mx-auto border-emerald-400/20 bg-emerald-400/[0.06] text-emerald-300">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
            Zero login · real sensors · in-memory evidence
          </span>

          <h1 className="mt-6 text-balance text-4xl font-bold leading-[1.05] tracking-tight text-white sm:text-6xl">
            Your voice is the trigger.
            <span className="block bg-gradient-to-r from-emerald-300 via-emerald-400 to-teal-300 bg-clip-text text-transparent">
              The evidence is the shield.
            </span>
          </h1>

          <p className="mx-auto mt-5 max-w-2xl text-sm leading-relaxed text-zinc-400 sm:text-base">
            VoxShield listens silently on the victim&apos;s phone. A secret Hinglish phrase, a panic
            word, or a high-decibel scream streams real GPS, speech transcripts, and 3-second audio
            clips to a guardian command center — without ever unlocking a screen.
          </p>

          <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
            <a href="/guard" onClick={go('/guard')} className="btn-primary w-full sm:w-auto">
              <Mic className="h-4 w-4" />
              Launch Victim Guard
              <ArrowRight className="h-4 w-4" />
            </a>
            <a href="/dashboard" onClick={go('/dashboard')} className="btn-ghost w-full sm:w-auto">
              <Activity className="h-4 w-4" />
              Open Guardian Dashboard
            </a>
          </div>

          <div className="mt-8 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-[11px] text-zinc-500">
            {['Chrome / Edge speech engine', 'Live OSM map', 'No database', 'Reset in one click'].map(
              (item) => (
                <span key={item} className="inline-flex items-center gap-1.5">
                  <Check className="h-3 w-3 text-emerald-500" />
                  {item}
                </span>
              )
            )}
          </div>
        </section>

        <section className="grid gap-5 lg:grid-cols-2">
          <article className="panel group relative overflow-hidden p-6 transition hover:border-emerald-400/20 sm:p-8">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -right-20 -top-20 h-64 w-64 rounded-full bg-emerald-500/[0.07] blur-2xl transition group-hover:bg-emerald-500/[0.11]"
            />
            <div className="flex items-start justify-between gap-4">
              <div className="grid h-12 w-12 place-items-center rounded-2xl bg-emerald-500/10 ring-1 ring-emerald-400/20">
                <Shield className="h-6 w-6 text-emerald-400" />
              </div>
              <span className="chip border-white/5 bg-black/30">Route /guard</span>
            </div>

            <h2 className="mt-6 text-xl font-bold tracking-tight text-white">Victim Guard</h2>
            <p className="mt-2 text-sm leading-relaxed text-zinc-400">
              Arm the phone, then lock it. The browser keeps watching the microphone, GPS, and
              movement while the screen shows nothing but a dim clock.
            </p>

            <ul className="mt-5 space-y-2.5">
              {GUARD_FEATURES.map(({ icon: Icon, label }) => (
                <li key={label} className="flex items-center gap-3 text-sm text-zinc-300">
                  <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-white/[0.04] text-emerald-400">
                    <Icon className="h-3.5 w-3.5" />
                  </span>
                  {label}
                </li>
              ))}
            </ul>

            <a href="/guard" onClick={go('/guard')} className="btn-primary mt-7 w-full">
              Start Guard Mode
              <ArrowRight className="h-4 w-4" />
            </a>
          </article>

          <article className="panel group relative overflow-hidden p-6 transition hover:border-red-400/20 sm:p-8">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -right-20 -top-20 h-64 w-64 rounded-full bg-red-500/[0.06] blur-2xl transition group-hover:bg-red-500/[0.1]"
            />
            <div className="flex items-start justify-between gap-4">
              <div className="grid h-12 w-12 place-items-center rounded-2xl bg-red-500/10 ring-1 ring-red-400/20">
                <Radio className="h-6 w-6 text-red-400" />
              </div>
              <span className="chip border-white/5 bg-black/30">Route /dashboard</span>
            </div>

            <h2 className="mt-6 text-xl font-bold tracking-tight text-white">Guardian Dashboard</h2>
            <p className="mt-2 text-sm leading-relaxed text-zinc-400">
              A live command center for a trusted contact. Watch the real GPS trail, read Hinglish
              transcripts, and replay every 3-second audio clip — even after the victim device goes
              offline.
            </p>

            <ul className="mt-5 space-y-2.5">
              {DASHBOARD_FEATURES.map(({ icon: Icon, label }) => (
                <li key={label} className="flex items-center gap-3 text-sm text-zinc-300">
                  <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-white/[0.04] text-red-400">
                    <Icon className="h-3.5 w-3.5" />
                  </span>
                  {label}
                </li>
              ))}
            </ul>

            <a href="/dashboard" onClick={go('/dashboard')} className="btn-ghost mt-7 w-full">
              Enter Command Center
              <ArrowRight className="h-4 w-4" />
            </a>
          </article>
        </section>

        <section className="mt-14 grid gap-4 sm:grid-cols-3">
          {[
            {
              step: '01',
              icon: Users,
              title: 'Arm both sides',
              copy: 'Open /guard on the victim phone and /dashboard on the guardian device. No accounts, no pairing codes.'
            },
            {
              step: '02',
              icon: Mic,
              title: 'Speak naturally',
              copy: 'A secret phrase, a panic word, or a sustained scream arms an SOS instantly. The phone stays locked and silent.'
            },
            {
              step: '03',
              icon: Activity,
              title: 'Evidence keeps flowing',
              copy: 'Every 3 seconds a Base64 audio clip, transcript, and GPS fix lands in the guardian vault until the session resets.'
            }
          ].map(({ step, icon: Icon, title, copy }) => (
            <article key={step} className="panel-soft p-5">
              <div className="flex items-center justify-between">
                <span className="grid h-9 w-9 place-items-center rounded-xl bg-white/[0.04] text-zinc-300">
                  <Icon className="h-4 w-4" />
                </span>
                <span className="text-[10px] font-bold tracking-[0.22em] text-zinc-600">{step}</span>
              </div>
              <h3 className="mt-4 text-sm font-semibold text-white">{title}</h3>
              <p className="mt-1.5 text-xs leading-relaxed text-zinc-500">{copy}</p>
            </article>
          ))}
        </section>

        <footer className="mt-14 border-t border-white/[0.05] pt-6 text-center text-[10px] leading-relaxed text-zinc-600">
          VoxShield prototype · browser sensors only · no audio, location, or transcript is written to
          disk · session evidence lives in server memory until reset.
        </footer>
      </main>
    </div>
  );
}

export default Home;