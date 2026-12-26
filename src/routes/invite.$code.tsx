import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/lib/api/cf.server";
import { refCookie, resolveRefCode, sharedCookieDomain } from "@/lib/api/auth.server";
import { VideoMark } from "@/components/tf/Logo";

export const Route = createFileRoute("/invite/$code")({
  head: () => ({
    meta: [
      { title: "Invite — Videotron" },
      { name: "description", content: "Join Videotron with an invite." },
    ],
  }),
  server: {
    handlers: {
      GET: async ({ request }) => {
        const url = new URL(request.url);
        const codeParam = decodeURIComponent(String(url.pathname.split("/").pop() ?? ""));
        // First-touch wins: an existing signed tf_ref cookie beats any later ?ref= / /invite/<code>.
        const ref = await resolveRefCode(request, codeParam || url.searchParams.get("ref"));
        const params = new URLSearchParams({ next: "/dashboard" });
        if (ref.code) {
          params.set("invite", ref.code);
          const info = await db<{ disabled: boolean } | null>("inviteInfo", { code: ref.code }).catch(() => null);
          if (info?.disabled) params.set("no_bonus", "1");
        }
        const headers = new Headers({ location: `/auth?${params.toString()}`, "cache-control": "no-store" });
        if (ref.code && !ref.locked) {
          headers.append("set-cookie", await refCookie(ref.code, sharedCookieDomain(url.origin)));
        }
        return new Response(null, { status: 302, headers });
      },
    },
  },
  component: Invite,
});

function Invite() {
  return (
    <div className="grid min-h-screen place-items-center bg-hero px-5">
      <div className="panel w-full max-w-md p-8 text-center">
        <VideoMark className="mx-auto h-10 w-10 text-primary" />
        <p className="mt-6 eyebrow text-primary">Invite</p>
        <h1 className="mt-3 font-display text-[24px] font-semibold">Opening sign-in...</h1>
        <a href="/auth" className="mt-6 inline-block font-mono text-xs uppercase tracking-widest text-primary underline">
          Go to sign-in
        </a>
      </div>
    </div>
  );
}
