import { Link } from "@tanstack/react-router";

/** Broadcast-viewfinder mark: a V inside a signal frame with a live dot. */
export function VideoMark({ className = "h-8 w-8" }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden="true" fill="none">
      <rect x="1.5" y="1.5" width="29" height="29" rx="2" stroke="currentColor" strokeWidth="2" />
      <path d="M8 10.5 15.5 23 23 10.5" stroke="currentColor" strokeWidth="2.6" strokeLinejoin="miter" />
      <rect x="22" y="6" width="4" height="4" fill="currentColor" />
    </svg>
  );
}

export function Logo() {
  return (
    <Link to="/" className="group flex items-center gap-2.5 text-foreground" aria-label="Videotron home">
      <VideoMark className="h-7 w-7 text-primary" />
      <span className="font-display text-base font-extrabold uppercase leading-none tracking-[0.04em] sm:text-lg">
        Videotron
      </span>
    </Link>
  );
}
