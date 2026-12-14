// Cloudflare rejects the `/* /index.html 200` catch-all that Nitro emits (it
// sees it as a redirect loop). The Worker renders every HTML route, so the
// file is not needed at all — drop it after the build.
import { rm, readFile, writeFile } from "node:fs/promises";

const pub = new URL("../.output/public/", import.meta.url);

await rm(new URL("_redirects", pub), { force: true });

// Cloudflare wants a trailing newline in _headers.
try {
  const file = new URL("_headers", pub);
  const text = await readFile(file, "utf8");
  if (!text.endsWith("\n")) await writeFile(file, text + "\n");
} catch {
  /* no _headers generated */
}

console.log("postbuild: cleaned Cloudflare asset metadata");
