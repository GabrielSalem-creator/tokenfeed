import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";
import { VideoMark } from "@/components/tf/Logo";

export const Route = createFileRoute("/invite/$code")({
  head: () => ({
    meta: [
      { title: "Invite — Videotron" },
      { name: "description", content: "Join Videotron with an invite and get bonus AI tokens." },
    ],
  }),
  component: Invite,
});

function Invite() {
  const { code } = Route.useParams();
  const nav = useNavigate();
  const clean = String(code ?? "").trim().toUpperCase();

  useEffect(() => {
    if (!/^[A-Z0-9-]{4,32}$/.test(clean)) return;
    localStorage.setItem("videotron_invite", clean);
    nav({ to: "/auth", search: { next: "/dashboard", invite: clean }, replace: true });
  }, [clean, nav]);

  return (
    <div className="grid min-h-screen place-items-center bg-hero px-5">
      <div className="w-full max-w-md border border-border bg-card p-8 text-center shadow-card">
        <VideoMark className="mx-auto h-10 w-10 text-primary" />
        <p className="mt-6 font-mono text-[11px] uppercase tracking-[0.24em] text-primary">Invite / {clean || "invalid"}</p>
        <h1 className="mt-3 font-display text-2xl font-bold uppercase">
          {/^[A-Z0-9-]{4,32}$/.test(clean) ? "Opening sign-in..." : "Invalid invite link"}
        </h1>
        {!/^[A-Z0-9-]{4,32}$/.test(clean) && (
          <a href="/auth" className="mt-6 inline-block font-mono text-xs uppercase tracking-widest text-primary underline">
            Go to sign-in
          </a>
        )}
      </div>
    </div>
  );
}
