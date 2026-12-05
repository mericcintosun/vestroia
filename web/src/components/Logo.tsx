/** The mark: three bars standing on the floor line. */
export function LogoMark({ className = "h-7 w-auto" }: { className?: string }) {
  return (
    <svg viewBox="0 0 40 32" className={className} aria-hidden>
      <rect x="5" y="11" width="8" height="17" rx="2.5" fill="#836ef9" />
      <rect x="16" y="3" width="8" height="25" rx="2.5" fill="#836ef9" />
      <rect x="27" y="17" width="8" height="11" rx="2.5" fill="#836ef9" />
      <rect x="1" y="28" width="38" height="2.4" rx="1.2" fill="#e6e9f2" />
    </svg>
  );
}

export function Logo() {
  return (
    <span className="flex items-center gap-2.5">
      <LogoMark />
      <span className="text-xl font-semibold tracking-tight text-text">Vestroia</span>
    </span>
  );
}
