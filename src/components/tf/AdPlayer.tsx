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

export function AdPlayer({
  platform,
  embedId,
  title,
  videoUrl,
}: {
  platform: string;
  embedId: string;
  title: string;
  videoUrl?: string | null;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [unmuted, setUnmuted] = useState(false);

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
      <video
        ref={videoRef}
        key={videoUrl}
        className="h-full w-full bg-background object-contain"
        src={videoUrl}
        autoPlay
        muted={!unmuted}
        playsInline
        controls
        controlsList="nodownload noplaybackrate"
        disablePictureInPicture
        loop
        title={title}
        onClick={handleVideoClick}
        onTouchStart={handleVideoClick}
      />
    );
  }
  if (platform === "tiktok") {
    return (
      <iframe
        key={embedId}
        className="h-full w-full"
        // Don't force muted so sound can play once the user interacts.
        src={`https://www.tiktok.com/player/v1/${embedId}?autoplay=1&loop=1&rel=0&progress_bar=0&play_button=0&volume_control=0&fullscreen_button=0&native_context_menu=0&closed_caption=0&music_info=0`}
        allow="accelerometer; autoplay; clipboard-write; encrypted-media; fullscreen; gyroscope; picture-in-picture; web-share"
        allowFullScreen
        title={title}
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
      />
    );
  }
  return <div ref={ref} className="h-full w-full overflow-y-auto p-2" />;
}
