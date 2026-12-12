/** Wordmark: a plug glyph + "CampusPlug". Inline SVG, no request. */
export function Logo({ className = "" }: { className?: string }) {
  return (
    <span className={`inline-flex items-center gap-1.5 font-extrabold tracking-tight text-brand-700 ${className}`}>
      <svg viewBox="0 0 32 32" width="26" height="26" aria-hidden="true">
        <rect width="32" height="32" rx="9" fill="currentColor" />
        <path d="M12 7v5M20 7v5" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" />
        <path d="M9 12h14v4a7 7 0 0 1-14 0v-4Z" fill="#fbb440" />
        <path d="M16 23v3" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" />
      </svg>
      <span className="text-lg">
        Campus<span className="text-accent-700">Plug</span>
      </span>
    </span>
  );
}
