import { cfEnv } from "./cf.server";

/** Constant-time check for machine-to-machine routes. */
export function isInternalRequest(request: Request): boolean {
  const expected = cfEnv().INTERNAL_KEY ?? "";
  const got = request.headers.get("x-tf-internal") ?? "";
  if (!expected || got.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ got.charCodeAt(i);
  return diff === 0;
}

export function internalJson(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}
