import { Link } from "@tanstack/react-router";

/** Machined optical viewfinder: a V inside a calibrated frame with one live signal dot. */
export function VideoMark({ className = "h-8 w-8" }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden="true" fill="none">
      <rect x="1" y="1" width="30" height="30" rx="2" stroke="currentColor" strokeWidth="1.5" />
      <path d="M9 10.5 16 22.5 23 10.5" stroke="currentColor" strokeWidth="2.2" strokeLinejoin="miter" />
      <rect x="22.5" y="6" width="3.5" height="3.5" fill="currentColor" />
    </svg>
  );
}

export function Logo() {
  return (
    <Link to="/" className="group flex items-center gap-2.5 text-foreground" aria-label="Videotron home">
      <VideoMark className="h-7 w-7 text-primary transition-transform duration-200 group-hover:scale-[1.04]" />
      <span className="font-display text-[17px] font-bold uppercase leading-none tracking-[-0.02em]">
        Videotron
      </span>
    </Link>
  );
}
