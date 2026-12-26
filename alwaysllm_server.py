#!/usr/bin/env python3
"""HTTP API around the exact alwaysllm.py — no changes to alwaysllm.py.

Run:  python3 alwaysllm_server.py            # http://127.0.0.1:8765
      ALWAYSLLM_API_KEY=... python3 alwaysllm_server.py

Endpoints
  POST /ask            {"prompt", "model"?, "mode"?, "provider"?, "fresh"?, "simulate_block"?, "via_proxy"?}
  GET  /health
  GET  /rank
  GET  /stats
  GET  /models
  GET  /bench?n=4
"""
import json, os, subprocess, sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
SCRIPT = os.path.join(HERE, "alwaysllm.py")
STATE_DIR = os.environ.get("FRELLM_DIR") or HERE
API_KEY = os.environ.get("ALWAYSLLM_API_KEY") or ""


def run_cli(args, timeout=240):
    env = dict(os.environ)
    env["FRELLM_DIR"] = STATE_DIR
    p = subprocess.run([sys.executable, SCRIPT] + args, capture_output=True, text=True, env=env, timeout=timeout)
    return p


class Handler(BaseHTTPRequestHandler):
    def _send(self, status, body, ctype="application/json"):
        data = body.encode("utf-8") if isinstance(body, str) else json.dumps(body).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def _authorized(self):
        if not API_KEY:
            return True
        return self.headers.get("Authorization", "").replace("Bearer ", "").strip() == API_KEY

    def do_GET(self):
        if not self._authorized():
            return self._send(401, {"error": "unauthorized"})
        path = self.path.split("?", 1)[0]
        if path == "/health":
            return self._send(200, {"ok": True, "script": SCRIPT})
        args = {"/rank": ["--rank"], "/stats": ["--stats"], "/models": ["--models"]}.get(path)
        if args:
            p = run_cli(args)
            return self._send(200, p.stdout.strip() or p.stderr.strip(), "text/plain; charset=utf-8")
        if path == "/bench":
            n = self.path.split("n=", 1)[1].split("&")[0] if "n=" in self.path else "4"
            n = n if n.isdigit() else "4"
            p = run_cli(["--bench", n])
            return self._send(200, p.stdout.strip() or p.stderr.strip(), "text/plain; charset=utf-8")
        return self._send(404, {"error": "not found"})

    def do_POST(self):
        if not self._authorized():
            return self._send(401, {"error": "unauthorized"})
        if self.path.split("?", 1)[0] != "/ask":
            return self._send(404, {"error": "not found"})
        try:
            n = int(self.headers.get("Content-Length", "0"))
            body = json.loads(self.rfile.read(n) or b"{}")
        except Exception as e:
            return self._send(400, {"error": str(e)})
        prompt = str(body.get("prompt") or "").strip()
        if not prompt:
            return self._send(400, {"error": "prompt is required"})
        args = ["--json"]
        if body.get("mode") == "fast" or body.get("fast"):
            args.append("--fast")
        if body.get("model"):
            args += ["--model", str(body["model"])]
        if body.get("provider"):
            args += ["--provider", str(body["provider"])]
        if body.get("fresh"):
            args.append("--fresh")
        if body.get("simulate_block"):
            args.append("--simulate-block")
        if body.get("via_proxy"):
            args.append("--via-proxy")
        args.append(prompt)
        try:
            p = run_cli(args)
        except subprocess.TimeoutExpired:
            return self._send(504, {"error": "alwaysllm timed out"})
        for line in p.stdout.splitlines():
            line = line.strip()
            if line.startswith("{"):
                try:
                    j = json.loads(line)
                    if "answer" in j:
                        return self._send(200, j)
                except Exception:
                    continue
        return self._send(502, {"error": "no answer", "stderr": p.stderr[-500:], "stdout": p.stdout[-500:]})

    def log_message(self, fmt, *args):
        sys.stderr.write("[alwaysllm-api] " + (fmt % args) + "\n")


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "8765"))
    host = os.environ.get("HOST", "127.0.0.1")
    print(f"alwaysllm API on http://{host}:{port}", file=sys.stderr, flush=True)
    ThreadingHTTPServer((host, port), Handler).serve_forever()
