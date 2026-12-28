import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet, Link, createRootRouteWithContext, useRouter, HeadContent, Scripts, type ErrorComponentProps,
} from "@tanstack/react-router";
import { useEffect, type ReactNode } from "react";
import { Toaster } from "@/components/ui/sonner";
import { THEME_INIT } from "@/components/tf/ThemeToggle";
import appCss from "../styles.css?url";
import { reportLovableError } from "../lib/lovable-error-reporting";
import { startTracking, track } from "@/lib/track";

function NotFoundComponent() {
  return (
    <div className="grid min-h-screen place-items-center bg-hero px-5">
      <div className="panel w-full max-w-sm p-8 text-center">
        <p className="eyebrow">Aperture / 404</p>
        <p className="readout mt-6 text-7xl font-medium text-foreground">404</p>
        <p className="mt-4 text-sm text-muted-foreground">This frame doesn't exist or has been moved.</p>
        <Link to="/" className="mt-7 inline-flex h-11 items-center justify-center bg-primary px-6 font-mono text-[11px] uppercase tracking-[0.16em] text-primary-foreground hover:opacity-90">Go home</Link>
      </div>
    </div>
  );
}

function ErrorComponent({ error, reset }: ErrorComponentProps) {
  console.error(error);
  const router = useRouter();
  useEffect(() => { reportLovableError(error, { boundary: "tanstack_root_error_component" }); }, [error]);
  return (
    <div className="grid min-h-screen place-items-center bg-hero px-5">
      <div className="panel w-full max-w-sm p-8 text-center">
        <p className="eyebrow text-hot">Signal interrupted</p>
        <h1 className="mt-4 font-display text-2xl font-semibold text-foreground">This page didn't load</h1>
        <p className="mt-2 text-sm text-muted-foreground">Something went wrong. Try again or head home.</p>
        <div className="mt-7 flex flex-col gap-2">
          <button onClick={() => { router.invalidate(); reset(); }} className="h-11 bg-primary font-mono text-[11px] uppercase tracking-[0.16em] text-primary-foreground hover:opacity-90">Try again</button>
          <a href="/" className="flex h-11 items-center justify-center border border-border font-mono text-[11px] uppercase tracking-[0.16em] text-foreground hover:bg-secondary">Go home</a>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: "Videotron: Watch tech ads. Earn AI credit." },
      { name: "description", content: "Watch short tech videos, prove you watched, and spend the credit on AI models in chat or through an OpenAI-compatible API. Credit is not withdrawable cash." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
      { rel: "stylesheet", href: "https://fonts.googleapis.com/css2?family=Cormorant+Garamond:ital,wght@0,400;0,500;0,600;1,400;1,500&family=Space+Grotesk:wght@500;600;700&family=Inter:wght@400;500;600&family=IBM+Plex+Mono:wght@400;500;600&display=swap" },
      { rel: "stylesheet", href: appCss },
      { rel: "icon", href: "/favicon.svg", type: "image/svg+xml" },
      { rel: "alternate icon", href: "/favicon.ico", type: "image/x-icon" },
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: THEME_INIT }} /><HeadContent /></head>
      <body>{children}<Scripts /></body>
    </html>
  );
}

function Tracker() {
  const router = useRouter();
  useEffect(() => {
    startTracking();
    track("page_view", { referrer: document.referrer && !document.referrer.startsWith(location.origin) ? document.referrer.slice(0, 120) : null });
    let last = location.pathname;
    return router.subscribe("onResolved", () => {
      if (location.pathname !== last) { last = location.pathname; track("page_view"); }
    });
  }, [router]);
  return null;
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();
  return (
    <QueryClientProvider client={queryClient}>
      <Outlet />
      <Tracker />
      <Toaster theme="light" position="top-center" />
    </QueryClientProvider>
  );
}
