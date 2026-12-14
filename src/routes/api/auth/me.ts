import { createFileRoute } from "@tanstack/react-router";
import { currentSession } from "@/lib/api/auth.server";

export const Route = createFileRoute("/api/auth/me")({
  server: {
    handlers: {
      GET: async () => {
        const session = await currentSession();
        return new Response(
          JSON.stringify({
            user: session?.user ?? null,
            isAdmin: session?.isAdmin ?? false,
          }),
          {
            headers: {
              "content-type": "application/json",
              "cache-control": "no-store",
            },
          },
        );
      },
    },
  },
});
