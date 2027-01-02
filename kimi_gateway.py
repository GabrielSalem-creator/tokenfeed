#!/usr/bin/env python3
"""
kimi_gateway.py: OpenAI-compatible gateway for the Kimi backends we operate
(faceb.ai for Flash, kimi-k31.com for Pro). Stdlib only.

Run it on any always-on machine and put it behind a tunnel / reverse proxy, then set two Worker secrets:
    KIMI_BASE_URL  e.g. https://kimi.example.com/v1
    KIMI_API_KEY   the same value you export here as KIMI_GATEWAY_KEY

    export KIMI_GATEWAY_KEY='<long random string>'
    python3 kimi_gateway.py --serve 8799

No credentials live in this file. Accounts are created on demand and kept in kimi_pool.json (mode 0600,
git-ignored). Optional: KIMI_PROXIES="host:port,host:port" to spread requests across proxies.

Models: kimi-k3.2-flash (30,000 tokens/day per account, new account created when one runs out),
        kimi-k3.1-pro (credit accounts, daily check-in; falls back to Flash), kimi (Pro first, Flash fallback).
"""
import json, os, sys, time, uuid, random, string, re, threading, hmac
import urllib.request, urllib.error, urllib.parse, http.cookiejar
import http.server, socketserver

try:
    HERE = os.path.dirname(os.path.abspath(__file__))
except NameError:
    HERE = os.getcwd()

POOL_FILE = os.path.join(HERE, "kimi_pool.json")
UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/156 Safari/537.36"
MAIL_BASE = "https://mail.kinoveai.cv"
GATEWAY_KEY = os.environ.get("KIMI_GATEWAY_KEY", "")
LOCK = threading.RLock()


def _proxies():
    return [p.strip() for p in os.environ.get("KIMI_PROXIES", "").split(",") if p.strip()]


def _req(url, data=None, headers=None, timeout=90, proxy=None, form=False):
    h = {"User-Agent": UA, "Accept": "*/*"}
    if data is not None:
        h["Content-Type"] = "application/x-www-form-urlencoded" if form else "application/json"
    h.update(headers or {})
    body = None
    if data is not None:
        body = urllib.parse.urlencode(data).encode() if form else json.dumps(data).encode()
    handlers = []
    if proxy:
        handlers.append(urllib.request.ProxyHandler({"http": "http://" + proxy, "https": "http://" + proxy}))
    op = urllib.request.build_opener(*handlers)
    req = urllib.request.Request(url, data=body, headers=h)
    try:
        with op.open(req, timeout=timeout) as r:
            return r.read().decode("utf-8", "replace"), dict(r.headers), r.status
    except urllib.error.HTTPError as e:
        return e.read().decode("utf-8", "replace"), dict(e.headers), e.code


def _req_retry(url, data=None, headers=None, timeout=90, form=False, tries=3, code_ok=(200, 201, 202)):
    """Direct first, then rotate through proxies on 403/429/5xx."""
    last = None
    px_list = _proxies()[:3]
    for i in range(tries + len(px_list)):
        px = None if i == 0 or not px_list else px_list[(i - 1) % len(px_list)]
        try:
            body, hd, code = _req(url, data, headers, timeout, proxy=px, form=form)
            last = (body, hd, code)
            if code in code_ok or code not in (403, 404, 429, 502, 503, 520, 521, 522, 524, 530):
                return last
        except Exception as e:
            last = (str(e), {}, 0)
        time.sleep(0.6 + random.random() * 0.8)
    return last


# ----------------------------------------------------------------------------- mailboxes
def new_mailbox():
    u = "km" + "".join(random.choices(string.digits, k=6))
    pw = "Km-" + "".join(random.choices(string.ascii_letters + string.digits, k=8)) + "!9"
    raw = _req_retry(MAIL_BASE + "/api/register", {"username": u, "password": pw}, {"User-Agent": UA}, timeout=25)
    j = json.loads(raw[0])
    if not j.get("ok"):
        raise RuntimeError(f"mailbox: {j}")
    return {"user": u, "password": pw, "api_key": j["api_key"], "address": j["address"]}


def read_mail_token(acct, pattern, tries=12, delay=3):
    u = acct["user"]
    auth = {"User-Agent": UA, "Authorization": "Bearer " + acct["api_key"]}
    for _ in range(tries):
        time.sleep(delay)
        b, _, c = _req(f"{MAIL_BASE}/api/messages?mailbox={u}&limit=3", None, auth, timeout=20)
        if c != 200:
            continue
        try:
            ms = json.loads(b).get("messages") or []
        except Exception:
            continue
        if not ms:
            continue
        b2, _, _ = _req(f"{MAIL_BASE}/api/messages/{ms[0]['id']}?mailbox={u}", None, auth, timeout=20)
        try:
            m = json.loads(b2)["message"]
        except Exception:
            continue
        found = re.findall(pattern, (m.get("text") or "") + (m.get("html") or ""))
        if found:
            return found[0]
    return None


# ----------------------------------------------------------------------------- pool
def _today():
    return time.strftime("%Y-%m-%d", time.gmtime())


def load_pool():
    try:
        with open(POOL_FILE) as f:
            p = json.load(f)
    except Exception:
        p = {}
    p.setdefault("faceb", [])
    p.setdefault("k31", [])
    return p


def save_pool(p):
    tmp = POOL_FILE + ".tmp"
    with open(tmp, "w") as f:
        json.dump(p, f, indent=2)
    os.chmod(tmp, 0o600)
    os.replace(tmp, POOL_FILE)


def create_faceb_account():
    mb = new_mailbox()
    email = mb["address"]
    pw = "Kf-" + "".join(random.choices(string.ascii_letters + string.digits, k=10)) + "!7Z"
    jar = http.cookiejar.CookieJar()
    op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
    hdr = {"User-Agent": UA, "Referer": "https://faceb.ai/signup/", "Origin": "https://faceb.ai"}
    with op.open(urllib.request.Request("https://faceb.ai/signup/", headers=hdr), timeout=30) as r:
        html = r.read().decode("utf-8", "replace")
    m = re.findall(r'name="csrfmiddlewaretoken" value="([^"]+)"', html)
    csrf = m[0] if m else next((c.value for c in jar if c.name == "csrftoken"), "")
    form = {"csrfmiddlewaretoken": csrf, "company_website": "", "js_ok": "1", "email": email, "password": pw}
    req = urllib.request.Request("https://faceb.ai/signup/", data=urllib.parse.urlencode(form).encode(),
                                 headers=dict(hdr, **{"Content-Type": "application/x-www-form-urlencoded"}))
    with op.open(req, timeout=30) as r:
        r.read()
    ck = {c.name: c.value for c in jar}
    if "sessionid" not in ck:
        raise RuntimeError("faceb signup failed (no session)")
    acct = {"email": email, "password": pw, "csrftoken": ck.get("csrftoken", ""),
            "sessionid": ck["sessionid"], "balance": 30000, "day": _today(), "created": time.time()}
    with LOCK:
        pool = load_pool()
        pool["faceb"].append(acct)
        save_pool(pool)
    return acct


def _fb_headers(acct):
    return {"Cookie": f"csrftoken={acct['csrftoken']}; sessionid={acct['sessionid']}",
            "X-CSRFToken": acct["csrftoken"], "Origin": "https://faceb.ai", "Referer": "https://faceb.ai/chat/"}


def ask_flash(prompt, model="moonshotai/kimi-k3.2-flash", tries=4):
    raw, code = "", 0
    for _ in range(tries):
        with LOCK:
            pool = load_pool()
            today = _today()
            for a in pool["faceb"]:
                if a.get("day") != today:
                    a["day"], a["balance"] = today, 30000
            live = sorted([a for a in pool["faceb"] if a.get("balance", 0) >= 600],
                          key=lambda x: x.get("created", 0), reverse=True)
            acct = live[0] if live else None
        if acct is None:
            create_faceb_account()
            continue
        body = {"conversation_id": None, "bot_slug": None, "project_id": None, "model": model, "content": prompt,
                "attachments": [], "web_search": False, "notify_email": False}
        raw, _, code = _req_retry("https://faceb.ai/chat/send/", body, _fb_headers(acct), timeout=120, tries=2)
        text, event, usage = "", "", {}
        for line in (raw or "").splitlines():
            if line.startswith("event: "):
                event = line[7:].strip()
            elif line.startswith("data: "):
                try:
                    j = json.loads(line[6:])
                except Exception:
                    continue
                if event == "delta":
                    text += j.get("text", "")
                elif event == "done":
                    usage = {"credits_balance": j.get("credits_balance")}
        with LOCK:
            pool = load_pool()
            cur = next((a for a in pool["faceb"] if a["email"] == acct["email"]), None)
            if cur is not None:
                cur["day"] = today
                cur["balance"] = usage.get("credits_balance") if (code == 200 and text and usage.get("credits_balance") is not None) else (cur.get("balance", 0) if (code == 200 and text) else 0)
                save_pool(pool)
        if code == 200 and text:
            return text.strip()
        time.sleep(0.4)
    raise RuntimeError(f"faceb: no account answered ({code} {str(raw)[:120]})")


def create_k31_account():
    mb = new_mailbox()
    email = mb["address"]
    hdr = {"User-Agent": UA, "Origin": "https://kimi-k31.com", "Referer": "https://kimi-k31.com/"}
    b, _, c = _req_retry("https://kimi-k31.com/api/auth/magic-link", {"email": email},
                         dict(hdr, **{"Content-Type": "application/json"}), timeout=30)
    if c != 200 or '"ok":true' not in (b or ""):
        raise RuntimeError(f"k31 magic-link failed: {c}")
    tok = read_mail_token(mb, r"token=([A-Za-z0-9_-]+)")
    if not tok:
        raise RuntimeError("k31: no magic token in mailbox")
    jar = http.cookiejar.CookieJar()
    op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
    req = urllib.request.Request("https://kimi-k31.com/auth/magic-link",
                                 data=urllib.parse.urlencode({"token": tok}).encode(),
                                 headers={"User-Agent": UA, "Origin": "https://kimi-k31.com", "Referer": "https://kimi-k31.com/",
                                          "Content-Type": "application/x-www-form-urlencoded"})
    try:
        op.open(req, timeout=30).read()
    except urllib.error.HTTPError:
        pass
    sess = next((c.value for c in jar if c.name == "kimik31-session"), "")
    if not sess:
        raise RuntimeError("k31: sign-in gave no session")
    acct = {"email": email, "cookie": sess, "credits": None, "created": time.time(), "checkin_day": ""}
    with LOCK:
        pool = load_pool()
        pool["k31"].append(acct)
        save_pool(pool)
    return acct


def _k31_headers(acct):
    return {"Cookie": "kimik31-session=" + acct["cookie"], "Origin": "https://kimi-k31.com", "Referer": "https://kimi-k31.com/"}


def k31_balance(acct):
    b, _, _ = _req("https://kimi-k31.com/api/credit-balance", None, _k31_headers(acct), timeout=25)
    try:
        return json.loads(b).get("balance", 0)
    except Exception:
        return 0


def k31_checkin(acct):
    b, _, _ = _req("https://kimi-k31.com/api/daily-checkin", {}, _k31_headers(acct), timeout=25)
    try:
        return json.loads(b)
    except Exception:
        return {"raw": b[:120]}


def ask_pro(prompt, variant="pro"):
    with LOCK:
        pool = load_pool()
        today = _today()
        if not pool["k31"]:
            pass
        for a in pool["k31"]:
            if a.get("checkin_day") != today:
                try:
                    k31_checkin(a)
                    a["checkin_day"] = today
                    a["credits"] = k31_balance(a)
                except Exception:
                    pass
        save_pool(pool)
        cands = [dict(a) for a in pool["k31"] if a.get("credits") is None or (a.get("credits") or 0) > 0]
    if not cands:
        try:
            cands = [create_k31_account()]
        except Exception as e:
            raise RuntimeError(f"k31: no credits and could not create an account ({str(e)[:100]})")
    errs = []
    for acct in cands:
        hdr = _k31_headers(acct)
        cid = None
        for _ in range(3):
            body = {"chatId": None, "content": prompt, "attachments": [], "idempotencyKey": uuid.uuid4().hex, "variant": variant}
            b, _, c = _req_retry("https://kimi-k31.com/api/chat/send", body, hdr, timeout=60, tries=2)
            if c in (200, 202):
                try:
                    cid = json.loads(b).get("chatId")
                except Exception:
                    cid = None
                if cid:
                    break
            if c == 402:
                break
            time.sleep(3)
        if not cid:
            errs.append(f"{acct['email']}: no chatId")
            with LOCK:
                pool = load_pool()
                for a in pool["k31"]:
                    if a["email"] == acct["email"]:
                        a["credits"] = 0
                save_pool(pool)
            continue
        for _ in range(45):
            time.sleep(2)
            b, _, _ = _req(f"https://kimi-k31.com/api/chat/{cid}", None, hdr, timeout=30)
            try:
                j = json.loads(b)
            except Exception:
                continue
            a = [m for m in (j.get("messages") or []) if m.get("role") == "assistant"]
            if a and a[0].get("status") == "succeeded":
                with LOCK:
                    pool = load_pool()
                    for x in pool["k31"]:
                        if x["email"] == acct["email"]:
                            x["credits"] = (j.get("chat") or {}).get("creditsRemaining")
                    save_pool(pool)
                return a[0].get("content", "").strip()
            if a and a[0].get("status") == "failed":
                errs.append(f"{acct['email']}: failed")
                break
    raise RuntimeError("k31: " + "; ".join(errs or ["timeout"]))


def ask(prompt, model="kimi"):
    if model in ("kimi-k3.2-flash", "flash"):
        return ask_flash(prompt), "kimi-k3.2-flash"
    try:
        return ask_pro(prompt), "kimi-k3.1-pro"
    except Exception:
        if model == "kimi-k3.1-pro":
            raise
        return ask_flash(prompt), "kimi-k3.2-flash"


def est_tokens(text):
    return max(1, (len(text or "") + 3) // 4)


# ----------------------------------------------------------------------------- HTTP
class Handler(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def _json(self, code, obj):
        b = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(b)))
        self.end_headers()
        self.wfile.write(b)

    def _authed(self):
        if not GATEWAY_KEY:
            return False
        got = (self.headers.get("Authorization") or "").removeprefix("Bearer ").strip()
        return hmac.compare_digest(got, GATEWAY_KEY)

    def do_GET(self):
        if not self._authed():
            return self._json(401, {"error": "unauthorized"})
        p = self.path.rstrip("/")
        if p.endswith("/v1/models"):
            self._json(200, {"object": "list", "data": [{"id": i, "object": "model", "owned_by": "moonshotai"} for i in ("kimi-k3.1-pro", "kimi-k3.2-flash", "kimi")]})
        elif p.endswith("/health"):
            pool = load_pool()
            self._json(200, {"ok": True, "faceb_accounts": len(pool["faceb"]), "k31_accounts": len(pool["k31"])})
        else:
            self._json(404, {"error": "not found"})

    def do_POST(self):
        if not self._authed():
            return self._json(401, {"error": {"message": "unauthorized", "type": "auth"}})
        n = int(self.headers.get("Content-Length", "0"))
        try:
            body = json.loads(self.rfile.read(n) or b"{}")
        except Exception:
            return self._json(400, {"error": "invalid json"})
        parts = []
        for m in body.get("messages") or []:
            c = m.get("content")
            if isinstance(c, list):
                c = " ".join(x.get("text", "") for x in c if isinstance(x, dict))
            if m.get("role") in ("user", "system", "assistant") and c:
                parts.append(c if len(body.get("messages") or []) == 1 else f"{str(m.get('role')).upper()}: {c}")
        prompt = "\n".join(parts).strip()
        if not prompt:
            return self._json(400, {"error": {"message": "no messages", "type": "invalid_request"}})
        model = body.get("model", "kimi")
        try:
            text, backend = ask(prompt, model)
        except Exception as e:
            return self._json(502, {"error": {"message": str(e)[:200], "type": "backend_error"}})
        usage = {"prompt_tokens": est_tokens(prompt), "completion_tokens": est_tokens(text)}
        usage["total_tokens"] = usage["prompt_tokens"] + usage["completion_tokens"]
        cid, created = "chatcmpl-" + uuid.uuid4().hex[:24], int(time.time())
        if body.get("stream"):
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.send_header("Cache-Control", "no-cache")
            self.end_headers()
            chunks = [
                {"id": cid, "object": "chat.completion.chunk", "created": created, "model": model, "choices": [{"index": 0, "delta": {"role": "assistant", "content": text}, "finish_reason": None}]},
                {"id": cid, "object": "chat.completion.chunk", "created": created, "model": model, "choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}]},
                {"id": cid, "object": "chat.completion.chunk", "created": created, "model": model, "choices": [], "usage": usage},
            ]
            self.wfile.write(("".join(f"data: {json.dumps(c)}\n\n" for c in chunks) + "data: [DONE]\n\n").encode())
            self.wfile.flush()
            return
        self._json(200, {"id": cid, "object": "chat.completion", "created": created, "model": model,
                         "choices": [{"index": 0, "message": {"role": "assistant", "content": text}, "finish_reason": "stop"}],
                         "usage": usage, "x_backend": backend})


def serve(port=8799):
    if not GATEWAY_KEY or len(GATEWAY_KEY) < 24:
        sys.exit("Set KIMI_GATEWAY_KEY to a long random string (24+ characters) before starting.")
    socketserver.TCPServer.allow_reuse_address = True
    with socketserver.ThreadingTCPServer(("127.0.0.1", port), Handler) as srv:
        print(f"Kimi gateway on http://127.0.0.1:{port}/v1 (models: kimi-k3.1-pro, kimi-k3.2-flash, kimi)")
        srv.serve_forever()


if __name__ == "__main__":
    a = sys.argv[1:]
    if "--serve" in a:
        i = a.index("--serve")
        serve(int(a[i + 1]) if i + 1 < len(a) and a[i + 1].isdigit() else 8799)
    elif a:
        print(ask(" ".join(a), "kimi")[0])
    else:
        print(__doc__)
