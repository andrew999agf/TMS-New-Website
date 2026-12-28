/**
 * A big, classic yellow smiley face for the home page's top banner.
 * Decorative only: hidden from screen readers and search engines' text.
 */
export function BigSmiley({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 200 200" aria-hidden="true" focusable="false" className={className} data-testid="big-smiley">
      <defs>
        <radialGradient id="smiley-face" cx="38%" cy="32%" r="75%">
          <stop offset="0%" stopColor="#FFE680" />
          <stop offset="55%" stopColor="#FFD43B" />
          <stop offset="100%" stopColor="#F2B705" />
        </radialGradient>
      </defs>
      <circle cx="100" cy="100" r="94" fill="url(#smiley-face)" stroke="#1B1F2A" strokeWidth="6" />
      <ellipse cx="70" cy="76" rx="11" ry="17" fill="#1B1F2A" />
      <ellipse cx="130" cy="76" rx="11" ry="17" fill="#1B1F2A" />
      <path d="M48 112 Q100 176 152 112" fill="none" stroke="#1B1F2A" strokeWidth="9" strokeLinecap="round" />
      <path d="M44 108 l10 6 M156 108 l-10 6" stroke="#1B1F2A" strokeWidth="6" strokeLinecap="round" />
    </svg>
  );
}
