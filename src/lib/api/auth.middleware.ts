import { createMiddleware } from "@tanstack/react-start";

/**
 * Server functions are part of the client module graph during dev, so
 * `auth.server` (and its `@tanstack/react-start/server` import) must be loaded
 * lazily inside the server-only middleware handler.
 */
export const requireAuth = createMiddleware({ type: "function" }).server(async ({ next }) => {
  const { currentSession } = await import("./auth.server");
  const session = await currentSession();
  if (!session) throw new Error("Unauthorized");
  return next({ context: { user: session.user, userId: session.user.id, isAdmin: session.isAdmin } });
});
