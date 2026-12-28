import { useEffect, useRef, useState } from "react";

declare global {
  interface Window {
    twttr?: { widgets: { createTweet: (id: string, el: HTMLElement, o?: object) => Promise<unknown> } };
  }
}

function loadX(): Promise<void> {
  if (window.twttr?.widgets) return Promise.resolve();
  return new Promise((res) => {
    const s = document.createElement("script");
    s.src = "https://platform.twitter.com/widgets.js";
    s.async = true;
    s.onload = () => {
      const wait = () => (window.twttr?.widgets ? res() : setTimeout(wait, 100));
      wait();
    };
    document.body.appendChild(s);
  });
}

export function VideoStage({
  platform,
  embedId,
  title,
  videoUrl,
  onDuration,
  onError,
  onReady,
}: {
  platform: string;
  embedId: string;
  title: string;
  videoUrl?: string | null;
  onDuration?: (seconds: number) => void;
  onError?: (kind: string) => void;
  /** Called once when the player shows signs of life; ms since it mounted. */
  onReady?: (ms: number) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [unmuted, setUnmuted] = useState(false);
  const mountedAt = useRef(Date.now());
  const readyRef = useRef(false);
  const markReady = () => {
    if (readyRef.current) return;
    readyRef.current = true;
    onReady?.(Date.now() - mountedAt.current);
  };
  // If nothing signals life within 10s the viewer is most likely staring at a
  // blank box (blocked embed, ad-blocker, autoplay refused). Record it.
  useEffect(() => {
    mountedAt.current = Date.now();
    readyRef.current = false;
    if (platform === "twitter") return;
    const t = setTimeout(() => { if (!readyRef.current) onError?.("no_ready"); }, 10_000);
    return () => clearTimeout(t);
  }, [platform, embedId, videoUrl]); // eslint-disable-line react-hooks/exhaustive-deps

  // First user interaction with the video unmutes it (browsers block
  // autoplay-with-sound until the user gestures).
  const handleVideoClick = () => {
    if (videoRef.current) {
      videoRef.current.muted = false;
      videoRef.current.play().catch(() => undefined);
    }
    setUnmuted(true);
  };

  useEffect(() => {
    if (platform !== "twitter" || !ref.current) return;
    const el = ref.current;
    el.innerHTML = "";
    let alive = true;
    loadX().then(() => {
      if (alive) window.twttr!.widgets.createTweet(embedId, el, { theme: "dark", align: "center", conversation: "none", dnt: true });
    });
    return () => {
      alive = false;
    };
  }, [platform, embedId]);

  if (platform === "video" && videoUrl) {
    return (
      <div className="relative h-full w-full bg-[#0c1218]">
        <video
          ref={videoRef}
          key={videoUrl}
          className="h-full w-full bg-[#0c1218] object-contain"
          src={videoUrl}
          autoPlay
          muted={!unmuted}
          playsInline
          controls
          controlsList="nodownload noplaybackrate"
          disablePictureInPicture
          loop
          title={title}
          onError={() => onError?.("video_load")}
          onClick={handleVideoClick}
          onTouchStart={handleVideoClick}
          onPlaying={markReady}
          onLoadedMetadata={(e) => { const d = e.currentTarget.duration; if (onDuration && Number.isFinite(d) && d > 0) onDuration(d); }}
        />
        {!unmuted && (
          <button
            type="button"
            onClick={handleVideoClick}
            className="absolute bottom-4 left-4 z-10 border border-signal/40 bg-[#121a21]/90 px-3 py-2 font-mono text-[10px] uppercase tracking-[0.14em] text-signal backdrop-blur-sm"
          >
            Tap for sound
          </button>
        )}
      </div>
    );
  }
  if (platform === "tiktok") {
    return (
      <iframe
        key={embedId}
        className="h-full w-full"
        src={`https://www.tiktok.com/embed/v2/${embedId}?lang=en-US&autoplay=1`}
        allow="accelerometer; autoplay; clipboard-write; encrypted-media; fullscreen; gyroscope; picture-in-picture; web-share"
        allowFullScreen
        title={title}
        onLoad={markReady}
      />
    );
  }
  if (platform === "youtube") {
    const src = `https://www.youtube-nocookie.com/embed/${embedId}?autoplay=1&controls=0&rel=0&playsinline=1&loop=1&playlist=${embedId}&modestbranding=1&iv_load_policy=3`;
    return (
      <iframe
        key={embedId}
        className="h-full w-full"
        src={src}
        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
        referrerPolicy="strict-origin-when-cross-origin"
        allowFullScreen
        title={title}
        onLoad={markReady}
      />
    );
  }
  return <div ref={ref} className="h-full w-full overflow-y-auto p-2" />;
}
