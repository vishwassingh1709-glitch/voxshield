export default function Logo({ compact = false, className = '' }) {
  return (
    <span className={`flex items-center gap-3 ${className}`}>
      <span className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-white shadow-lg shadow-[#3b1538]/30">
        <svg viewBox="0 0 40 40" className="h-9 w-9" aria-hidden="true">
          <path
            d="M20 6.5l10 3.8v8c0 5.7-3.9 10.4-10 12.2-6.1-1.8-10-6.5-10-12.2v-8z"
            fill="#3B1538"
          />
          <path
            d="M20 6.5l10 3.8v8c0 5.7-3.9 10.4-10 12.2-6.1-1.8-10-6.5-10-12.2v-8z"
            fill="none"
            stroke="#F7941D"
            strokeWidth="1.4"
            strokeOpacity="0.5"
          />
          <g stroke="#F7941D" strokeWidth="2.2" strokeLinecap="round">
            <path d="M15 15.5v9" />
            <path d="M20 12.5v15" />
            <path d="M25 15.5v9" />
          </g>
        </svg>
      </span>
      <span className="leading-tight">
        <span className="block font-display text-xl font-bold tracking-tight text-white">
          VoxShield
        </span>
        {!compact && (
          <span className="mt-0.5 block text-[10px] font-semibold uppercase tracking-[0.2em] text-white/70">
            Your Voice. Your Shield.
          </span>
        )}
      </span>
    </span>
  );
}
