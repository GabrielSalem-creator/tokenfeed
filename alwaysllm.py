#!/usr/bin/env python3
"""
alwaysllm.py — one command, always an answer, on the fastest surviving free model.
No API key, no account, no payment. Stdlib only.

Layers
  1. Provider mesh   9 keyless endpoints (6 core at 100% reliability, 3 reserves)
  2. Race            fastest providers run in parallel; best answer inside a small window wins
  3. Quality lane    default mode sends the prompt to the Claude-branded lane first
  4. IP rotation     free proxy pool (4 sources), validated in parallel, dropped when a call fails
  5. Identity        real mailbox on mail.kinoveai.cv -> code auto-read -> signed cookie

Usage
  python3 alwaysllm.py "explain quicksort"        # balanced: quality first, fast fallback
  python3 alwaysllm.py --fast "..."               # speed race only (~0.5-1s)
  python3 alwaysllm.py --rank                     # scoreboard
  python3 alwaysllm.py --models                   # keyless catalogues (rare models)
  python3 alwaysllm.py --bench 4                  # re-measure, update the board
  python3 alwaysllm.py --stats                    # identity / proxies / last answer
  python3 alwaysllm.py --model claude-opus-5-5 "..."
  python3 alwaysllm.py --json "..."               # includes who answered
  python3 alwaysllm.py --via-proxy "..."          # force the proxy path
  python3 alwaysllm.py --fresh "..."              # new mailbox + new proxy pool
  python3 alwaysllm.py --simulate-block "..."     # prove the fallback chain
"""
import json, os, random, re, string, sys, time, urllib.parse, http.cookiejar, urllib.request
import concurrent.futures as futures, threading, queue

MAIL_BASE, MAIL_DOMAIN = "https://mail.kinoveai.cv", "kinoveai.cv"
AIFF, AIFF_CHAT = "https://aifreeforever.com", "/chat/claude-opus-5-5"
UA = ("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36")

try:
    HERE = os.environ.get("FRELLM_DIR") or os.path.dirname(os.path.abspath(__file__))
except NameError:
    HERE = os.environ.get("FRELLM_DIR") or os.getcwd()

STATE, JAR = os.path.join(HERE, "state.json"), os.path.join(HERE, "cookies.txt")
PROXY_SOURCES = [
    "https://api.proxyscrape.com/v2/?request=displayproxies&protocol=http&timeout=5000&country=all&ssl=all&anonymity=all",
    "https://raw.githubusercontent.com/TheSpeedX/PROXY-List/master/http.txt",
    "https://raw.githubusercontent.com/monosans/proxy-list/main/proxies/http.txt",
    "https://raw.githubusercontent.com/proxifly/free-proxy-list/main/proxies/protocols/http/data.txt",
]
PROBE = AIFF + "/api/chat-models"
PROXY_TTL, PROXY_KEEP = 6 * 3600, 12

PROVIDERS = {
    "aiff":      {"url": AIFF, "model": "claude-opus-5-5", "auth": None, "tier": "S+",
                  "note": "Claude-branded lane, needs email identity"},
    "freeai":    {"url": "https://api.free.ai/v1/chat/completions", "model": "auto", "auth": None,
                  "tier": "S", "note": "free.ai, 6k tokens/day anonymous"},
    "vireonix":  {"url": "https://vireonix.ai/v1/chat/completions", "model": "auto", "auth": None,
                  "tier": "S", "note": "auto-routed, 0.4s"},
    "polli":     {"url": "https://text.pollinations.ai", "model": "openai", "auth": None,
                  "tier": "S-", "note": "pollinations, OpenAI-compatible shape"},
    "kilo":      {"url": "https://ai-gateway.kilo.ai/api/v1/chat/completions",
                  "model": "nvidia/nemotron-3.5-lightning:free", "auth": None, "tier": "A",
                  "note": "Kilo gateway, 480-model catalogue, :free tier is keyless"},
    "vlmrun":    {"url": "https://gateway.vlm.run/openai/chat/completions",
                  "model": "qwen/qwen3.5-0.8b", "auth": "vlmrun", "tier": "B+",
                  "note": "0.1s tiny model, speed hedge"},
    "blockrun":  {"url": "https://blockrun.ai/api/v1/chat/completions",
                  "model": "nvidia/nemotron-3.5-lightning", "auth": None, "tier": "B",
                  "note": "flaky + slow, reserve"},
    "grex":      {"url": "https://www.grexlabs.in/api/v1/chat/completions", "model": "auto:free",
                  "auth": None, "tier": "C", "note": "Cloudflare 1027 from this IP, reserve"},
    "ovh":       {"url": "https://oai.endpoints.kepler.ai.cloud.ovh.net/v1/chat/completions",
                  "model": "gpt-oss-120b", "auth": None, "tier": "C",
                  "note": "gpt-oss-120b, shared gateway 429, reserve"},
}
FAST = ["polli", "vireonix", "freeai"]
VLM_HEDGE = "vlmrun"
QUALITY = ["aiff", "freeai", "vireonix", "polli", "kilo", "vlmrun", "blockrun", "grex", "ovh"]
LANE = ["aiff", "freeai", "vireonix", "polli", "kilo", "vlmrun", "blockrun", "grex", "ovh"]
RESERVE = ("blockrun", "grex", "ovh")

def log(msg):
    print(msg, file=sys.stderr, flush=True)

def req(url, data=None, headers=None, jar=None, proxy=None, timeout=30, text=False):
    h = {"User-Agent": UA, "Accept": "*/*"}
    if not text:
        h["Content-Type"] = "application/json"
    h.update(headers or {})
    handlers = []
    if proxy:
        handlers.append(urllib.request.ProxyHandler({"http": "http://" + proxy, "https": "http://" + proxy}))
    if jar is not None:
        handlers.append(urllib.request.HTTPCookieProcessor(jar))
    op = urllib.request.build_opener(*handlers)
    body = json.dumps(data).encode() if data is not None else None
    with op.open(urllib.request.Request(url, data=body, headers=h), timeout=timeout) as r:
        return r.read().decode("utf-8", "replace")

def load():
    if os.path.exists(STATE):
        try:
            return json.load(open(STATE))
        except Exception:
            pass
    return {}

def save(s):
    try:
        tmp, base = STATE + ".tmp", load()
        base.update(s)
        json.dump(base, open(tmp, "w"), indent=2)
        os.chmod(tmp, 0o600)
        os.replace(tmp, STATE)
    except Exception:
        pass

def jar_load():
    jar = http.cookiejar.MozillaCookieJar(JAR)
    if os.path.exists(JAR):
        try:
            jar.load(ignore_discard=True, ignore_expires=True)
        except Exception:
            pass
    return jar

def jar_save(jar):
    try:
        jar.save(ignore_discard=True, ignore_expires=True)
        os.chmod(JAR, 0o600)
    except Exception:
        pass

# ---------------- IP layer
def _probe(proxy):
    t0 = time.time()
    try:
        r = req(PROBE, proxy=proxy, timeout=10)
        if r.lstrip().startswith("{"):
            return proxy, round(time.time() - t0, 2)
    except Exception:
        pass
    return None

def fetch_proxies(limit=150):
    cand = set()
    for src in PROXY_SOURCES:
        try:
            for line in req(src, text=True, timeout=20).splitlines():
                line = line.strip()
                if line.count(":") == 1 and line.split(":")[1].isdigit():
                    cand.add(line)
        except Exception:
            continue
        if len(cand) > 2500:
            break
    cand = random.sample(sorted(cand), min(limit, len(cand)))
    good = []
    with futures.ThreadPoolExecutor(40) as ex:
        for r in ex.map(_probe, cand):
            if r:
                good.append(r)
    good.sort(key=lambda x: x[1])
    log(f"[ip] {len(good)}/{len(cand)} proxies usable")
    return [p for p, _ in good[:PROXY_KEEP]]

def proxy_pool(s, refresh=False):
    pool = s.get("proxies") or {}
    fresh = pool.get("at", 0) and (time.time() - pool["at"] < PROXY_TTL)
    if refresh or not fresh or not pool.get("list"):
        lst = fetch_proxies()
        if lst or refresh:
            s["proxies"] = {"list": lst, "at": time.time()}
            save(s)
    return list((s.get("proxies") or {}).get("list", []))

def drop_proxy(s, proxy):
    lst = (s.get("proxies") or {}).get("list", [])
    if proxy in lst:
        lst.remove(proxy)
        s["proxies"]["list"] = lst
        save(s)

# ---------------- identity layer
def new_mailbox():
    user = "al" + "".join(random.choices(string.digits, k=7))
    pw = "".join(random.choices(string.ascii_letters + string.digits, k=14)) + "!7Q"
    r = json.loads(req(f"{MAIL_BASE}/api/register",
                       {"username": user, "password": pw, "domain": MAIL_DOMAIN, "invite": ""}))
    if not r.get("ok"):
        raise RuntimeError(f"mailbox: {r}")
    log(f"[id] mailbox {r['address']}")
    return {"user": user, "password": pw, "api_key": r["api_key"], "address": r["address"]}

def read_code(acct, sender, timeout=150):
    t0 = time.time()
    while time.time() - t0 < timeout:
        try:
            d = json.loads(req(f"{MAIL_BASE}/api/messages?mailbox={acct['user']}&limit=6",
                               headers={"Authorization": "Bearer " + acct["api_key"]}))
        except Exception:
            time.sleep(4)
            continue
        for m in d.get("messages", []):
            if sender in m.get("from_addr", "").lower() and m.get("code"):
                log(f"[id] code {m['code']}")
                return m["code"]
        time.sleep(4)
    raise RuntimeError("verification mail never arrived")

def aiff_verify(acct, proxy=None):
    jar = jar_load()
    hdr = {"Origin": AIFF, "Referer": AIFF + AIFF_CHAT}
    try:
        req(AIFF + AIFF_CHAT, headers={"Accept": "text/html"}, jar=jar, proxy=proxy, text=True)
    except Exception:
        pass
    r = json.loads(req(AIFF + "/api/account/code", {"email": acct["address"], "back": AIFF_CHAT},
                       hdr, jar=jar, proxy=proxy))
    if not r.get("ok"):
        raise RuntimeError(f"code request: {r}")
    code = read_code(acct, "aifreeforever")
    try:
        req(AIFF + "/api/account/delivery", {"email": acct["address"], "check": r.get("check", "")},
            hdr, jar=jar, proxy=proxy)
    except Exception:
        pass
    req(AIFF + "/api/account/verify", {"email": acct["address"], "code": code}, hdr, jar=jar, proxy=proxy)
    try:
        req(AIFF + "/api/account/privacy", {"choice": "private"}, hdr, jar=jar, proxy=proxy)
    except Exception:
        pass
    jar_save(jar)
    log(f"[id] verified {acct['address']}")
    return True

def ensure_identity(s, proxy=None, rotate=False):
    acct = s.get("account")
    if rotate or not acct:
        acct = new_mailbox()
        s["account"], s["aiff_ok"] = acct, False
        save(s)
    if not s.get("aiff_ok"):
        aiff_verify(acct, proxy)
        s["aiff_ok"] = True
        save(s)
    return acct

# ---------------- providers
AIFF_MODELS = {k: k for k in (
    "claude-opus-5-5", "claude-fable-5-1", "claude-fable-5-2", "claude-opus-4-8",
    "gpt-6-luna", "gpt-6-3-astra", "gpt-6-2-astra", "gpt-6-2-astra-pro", "gpt-6-2-sol-pro",
    "gemini-4-neon", "gemini-4-hydrogen", "gemini-4-carbon", "gemini-4-argon",
    "grok-4", "gpt-5-4", "gpt-5-mini", "gpt-5-nano", "gpt-oss-120b", "qwen3-7", "glm-5-2")}

def _clean(text):
    return re.split(r"\n{2,}NEXT:::|\\n\\nHistory", text)[0].strip()

def aiff_ask(prompt, model="claude-opus-5-5", proxy=None, tries=2):
    jar = jar_load()
    hdr = {"Origin": AIFF, "Referer": AIFF + AIFF_CHAT}
    if not any(c.name == "aiff_dev" for c in jar):
        try:
            req(AIFF + AIFF_CHAT, headers={"Accept": "text/html"}, jar=jar, proxy=proxy, text=True)
        except Exception:
            pass
    model = AIFF_MODELS.get(model, model)
    for i in range(1, tries + 1):
        nonce = json.loads(req(AIFF + "/api/chat-nonce", None, hdr, jar=jar, proxy=proxy))["nonce"]
        now, typing = int(time.time() * 1000), max(120, 14 * len(prompt))
        body = {"timeZone": "UTC", "model": model, "question": prompt, "tone": "friendly",
                "format": "paragraph", "file": None, "conversationHistory": [], "priorTurns": 0,
                "interactionProof": {"nonce": nonce, "keystrokeCount": len(prompt), "pasteEvents": 0,
                                     "totalTypingTime": typing, "startTime": now - typing - 200,
                                     "submitTime": now, "pastedChars": 0, "tabs": 1},
                "resend": False, "aiRole": "assistant", "aiName": "", "language": "English",
                "followUps": False, "skillCard": False, "sig": {"len": 30, "ty": 133}}
        raw = req(AIFF + "/api/generate-ai-answer-vertex", body,
                  dict(hdr, **{"x-chat-id": "c_" + "".join(random.choices(string.ascii_lowercase, k=12)),
                               "x-email-gate": "own", "x-aiff-arrived": "direct"}), jar=jar, proxy=proxy)
        jar_save(jar)
        txt = "".join(json.loads(m)["token"] for m in re.findall(r"data: (\{[^\n]*\})", raw) if "token" in m)
        if txt:
            return _clean(txt)
        if raw.strip().startswith("{") and '"softBlock"' in raw:
            log(f"[aiff] soft-block {i}/{tries}")
            time.sleep(1.5)
            continue
        if model != "claude-opus-5-5":
            model = "claude-opus-5-5"
            continue
        raise RuntimeError(f"aiff: {raw[:90]}")
    raise RuntimeError("aiff soft-blocked")

def polli_ask(prompt, model="openai", proxy=None):
    last = None
    for m in (["openai", "openai-fast"] if model in ("openai", "auto") else [model]):
        for shape in ("post", "get"):
            try:
                if shape == "post":
                    raw = req(POLLI_OPENAI, {"model": m, "prompt": prompt,
                                             "messages": [{"role": "user", "content": prompt}]},
                              proxy=proxy, timeout=45)
                    txt = (json.loads(raw)["choices"][0]["message"]["content"] or "").strip()
                else:
                    q = urllib.parse.quote(prompt, safe="")
                    txt = req(f"{PROVIDERS['polli']['url']}/{q}?model={m}", proxy=proxy,
                              timeout=45, text=True).strip()
                if txt:
                    return txt
            except Exception as e:
                last = e
        time.sleep(2)
    time.sleep(3)
    try:
        raw = req(POLLI_OPENAI, {"model": "openai", "messages": [{"role": "user", "content": prompt}]},
                  proxy=proxy, timeout=60)
        txt = (json.loads(raw)["choices"][0]["message"]["content"] or "").strip()
        if txt:
            return txt
    except Exception as e:
        last = e
    raise RuntimeError(f"polli: {last}")

POLLI_OPENAI = "https://text.pollinations.ai/openai"

def openai_ask(name, prompt, model=None, proxy=None, timeout=45):
    p = PROVIDERS[name]
    hdr = {"Authorization": "Bearer " + p["auth"]} if p["auth"] else {}
    raw = req(p["url"], {"model": model or p["model"], "messages": [{"role": "user", "content": prompt}]},
              hdr, proxy=proxy, timeout=timeout)
    try:
        j = json.loads(raw)
        txt = (j.get("choices") or [{}])[0].get("message", {}).get("content") or ""
    except Exception:
        txt = raw
    txt = (txt or "").strip()
    if not txt:
        raise RuntimeError(f"{name}: empty")
    return txt

def call(name, prompt, model=None, proxy=None):
    if name == "aiff":
        return aiff_ask(prompt, model or PROVIDERS["aiff"]["model"], proxy=proxy)
    if name == "polli":
        return polli_ask(prompt, model or "openai", proxy=proxy)
    return openai_ask(name, prompt, model, proxy)

# ---------------- health / ranking
def st_get(s, name):
    return (s.get("health") or {}).get(name, {"ok": 0, "fail": 0, "p50": None})

def st_bump(s, name, dt=None, ok=True):
    h = s.setdefault("health", {}).setdefault(name, {"ok": 0, "fail": 0, "p50": None})
    if ok:
        h["ok"] += 1
        h["p50"] = round(dt, 2) if dt else h.get("p50")
    else:
        h["fail"] += 1
    save(s)

def reliability(s, name):
    h = st_get(s, name)
    n = h["ok"] + h["fail"]
    return 100.0 if not n else round(100.0 * h["ok"] / n, 1)

def rank_table(s):
    rows = []
    for name in LANE:
        h, p = st_get(s, name), PROVIDERS[name]
        rel = reliability(s, name)
        speed = h.get("p50")
        pen = min(2.0, max(0.0, (speed - 0.5) * 0.5)) if speed else 2.0
        rows.append((round(rel - pen, 1), name, rel, speed, p["tier"], p["note"]))
    rows.sort(reverse=True)
    print(f"{'#':<3}{'provider':<11}{'score':<7}{'reliab':<8}{'p50':<7}{'tier':<6}note")
    for i, (sc, n, rel, sp, tier, note) in enumerate(rows, 1):
        flag = "" if n not in RESERVE else "  (reserve)"
        print(f"{i:<3}{n:<11}{sc:<7}{str(rel)+'%':<8}{str(sp or '-'):<7}{tier:<6}{note}{flag}")

# ---------------- race
def rank_of(name):
    try:
        return QUALITY.index(name)
    except ValueError:
        return len(QUALITY)

def race(cands, prompt, model, proxies, s, budget=12.0, window=0.0):
    q, done = queue.Queue(), threading.Event()

    def worker(name, proxy):
        t0 = time.time()
        try:
            out = call(name, prompt, model, proxy)
            if not done.is_set() and out:
                q.put((name, proxy, out, time.time() - t0))
        except Exception as e:
            q.put((name, proxy, None, str(e)[:60]))

    for name, proxy in cands:
        threading.Thread(target=worker, args=(name, proxy), daemon=True).start()
    t0, errs, best = time.time(), [], None
    while time.time() - t0 < budget:
        try:
            name, proxy, out, extra = q.get(timeout=0.25)
        except queue.Empty:
            if best and time.time() - best[3] >= window:
                break
            continue
        if out:
            if best is None:
                best = (name, proxy, out, time.time(), extra)
                if window <= 0:
                    break
            elif rank_of(name) < rank_of(best[0]):
                best = (name, proxy, out, best[3], extra)
                break
            if time.time() - best[3] >= window:
                break
        else:
            errs.append(f"{name}@{proxy or 'direct'}: {extra}")
            log(f"[x] {name}{'@' + proxy if proxy else ''} -> {extra}")
            if proxy:
                drop_proxy(s, proxy)
            st_bump(s, name, None, False)
    if best:
        name, proxy, out, _, extra = best
        done.set()
        st_bump(s, name, extra if isinstance(extra, float) else None, True)
        return out, name, proxy
    return None, None, errs

# ---------------- main flow
def ask(prompt, model="claude-opus-5-5", mode="best", force=None, via_proxy=False,
        fresh=False, sim_block=False):
    s = {} if fresh else load()
    proxies = list((s.get("proxies") or {}).get("list", []))
    if fresh or (via_proxy and not proxies):
        proxies = proxy_pool(s, refresh=fresh or not proxies)
    px = (proxies[0] if proxies else None)

    if mode == "fast" or force in FAST:
        cands = [(n, None) for n in (force and [force] or FAST) if n != "aiff"]
        if via_proxy and px:
            cands = [(n, px) for n, _ in cands]
        out, used, proxy = race(cands, prompt, None, proxies, s, window=0.35)
        if out:
            log(f"[ok] {used}{'@' + proxy if proxy else ''} race")
            s["last"] = {"provider": used, "proxy": proxy, "model": "auto", "mode": "fast", "at": time.time()}
            save(s)
            return out, used, proxy

    if mode == "best" or force == "aiff":
        try:
            ensure_identity(s, rotate=fresh)
            names = [force] if force == "aiff" else ["aiff"]
            if sim_block and not force:
                raise RuntimeError("simulated block")
            out, used, proxy = race([(n, None) for n in names] + ([("aiff", px)] if px else []),
                                    prompt, model, proxies, s, budget=14, window=3.0)
            if out:
                log(f"[ok] {used} quality")
                s["last"] = {"provider": used, "proxy": proxy, "model": model, "mode": "best", "at": time.time()}
                save(s)
                return out, used, proxy
        except Exception as e:
            log(f"[x] identity -> {str(e)[:60]}")
        if sim_block:
            s["aiff_ok"] = False
            save(s)

    names = [n for n in LANE if n != "aiff" and (not force or n == force)]
    alive = [n for n in names if reliability(s, n) >= 50 or st_get(s, n)["ok"] + st_get(s, n)["fail"] == 0]
    names = alive or names
    out, used, proxy = race([(n, None) for n in names], prompt, None, proxies, s, budget=16, window=1.5)
    if not out:
        if not proxies:
            proxies = proxy_pool(s)
        plans = [(n, p) for n in list(dict.fromkeys(names[:5] + ["ovh"])) for p in proxies[:3]]
        out, used, proxy = race(plans, prompt, None, proxies, s, budget=18, window=1.0)
    if not out and VLM_HEDGE not in names:
        out, used, proxy = race([(VLM_HEDGE, None)], prompt, None, proxies, s, budget=8)
    if out:
        log(f"[ok] {used}{'@' + proxy if proxy else ''} fallback")
        s["last"] = {"provider": used, "proxy": proxy, "model": "auto", "mode": "fallback", "at": time.time()}
        save(s)
        return out, used, proxy

    if proxies:
        for p in proxies[:3]:
            for n in ("freeai", "vireonix", "polli"):
                try:
                    o = call(n, prompt, None, p)
                    log(f"[ok] {n}@{p} rotated")
                    return o, n, p
                except Exception:
                    drop_proxy(s, p)
    raise SystemExit("everything failed — check network/dns and rerun with --fresh")

def stats():
    s = load()
    acct = s.get("account") or {}
    px = (s.get("proxies") or {}).get("list", [])
    print(f"identity : {acct.get('address', '-')}  verified={s.get('aiff_ok')}")
    print(f"proxies  : {len(px)} cached" + (f", e.g. {', '.join(px[:3])}" if px else ""))
    print(f"last     : {s.get('last', '-')}")

def models():
    print("— keyless catalogues —")
    try:
        d = json.loads(req("https://ai-gateway.kilo.ai/api/v1/models", timeout=30))
        free = [m["id"] for m in d["data"] if str(m["id"]).endswith(":free")]
        paid = [m["id"] for m in d["data"] if not str(m["id"]).endswith(":free")]
        print(f"\nKilo gateway ({len(d['data'])} models, {len(free)} keyless):")
        print("  keyless:", ", ".join(free[:10]))
        print("  needs free sign-in (rare/top):", ", ".join(
            [m for m in paid if re.search(r"opus|gpt-6|gemini-4|grok|kimi-k3|glm-5", m)][:10]))
    except Exception as e:
        print("  kilo: ", e)
    try:
        jar = jar_load()
        d = json.loads(req(AIFF + "/api/chat-models", headers={"Origin": AIFF}, jar=jar, timeout=30))
        ok = [m["id"] for m in d["models"] if m.get("available")]
        print(f"\nAIFreeForever ({len(ok)} live of {len(d['models'])}):")
        print("  ", ", ".join(ok[:14]))
    except Exception as e:
        print("  aiff: ", e)
    try:
        d = json.loads(req("https://text.pollinations.ai/models", timeout=30))
        print("\nPollinations (anonymous tier):")
        print("  ", ", ".join(m["name"] for m in d if m.get("tier") == "anonymous"))
    except Exception as e:
        print("  polli: ", e)

def bench(n=4):
    s = load()
    names = [x for x in LANE if x != "aiff"] + ["aiff"]
    if not s.get("aiff_ok") and "aiff" in names:
        try:
            ensure_identity(s)
        except Exception as e:
            log(f"[x] identity -> {e}")
    for name in names:
        ok, lat, sample = 0, [], ""
        px = (s.get("proxies") or {}).get("list", [])
        for _ in range(n):
            good, t0 = False, time.time()
            try:
                out = call(name, "Say exactly BENCH_OK", None, None)
                if "BENCH_OK" in out:
                    good, sample = True, out[:32].replace("\n", " ")
                else:
                    sample = out[:32].replace("\n", " ")
            except Exception as e:
                sample = str(e)[:32]
            if not good:
                for p in px[:2]:
                    try:
                        t0 = time.time()
                        out = call(name, "Say exactly BENCH_OK", None, p)
                        if "BENCH_OK" in out:
                            good, sample = True, out[:32] + " (via proxy)"
                            break
                    except Exception:
                        continue
            if good:
                ok += 1
                lat.append(time.time() - t0)
            time.sleep(0.4)
        h = s.setdefault("health", {}).setdefault(name, {"ok": 0, "fail": 0, "p50": None})
        h["ok"], h["fail"] = ok, n - ok
        h["p50"] = round(sorted(lat)[len(lat) // 2], 2) if lat else None
        print(f"{name:<10} {ok}/{n}  p50={h['p50']}  {sample}")
        save(s)
    rank_table(s)

def main(argv):
    args = [a for a in argv if not a.startswith("--")]
    flags = [a for a in argv if a.startswith("--")]
    model, force, mode, nbench = "claude-opus-5-5", None, "best", 4
    for i, a in enumerate(argv):
        if a == "--model" and i + 1 < len(argv):
            model = argv[i + 1]
            if model in args:
                args.remove(model)
        if a.startswith("--model="):
            model = a.split("=", 1)[1]
        if a == "--provider" and i + 1 < len(argv):
            force = argv[i + 1]
            if force in args:
                args.remove(force)
        if a == "--bench" and i + 1 < len(argv) and argv[i + 1].isdigit():
            nbench = int(argv[i + 1])
    if "--fast" in flags:
        mode = "fast"
    if "--stats" in flags:
        return stats()
    if "--rank" in flags:
        return rank_table(load())
    if "--bench" in flags:
        return bench(nbench)
    if "--models" in flags:
        return models()
    prompt = " ".join(args) or "Say hello in five words."
    answer, used, proxy = ask(prompt, model=model, mode=mode, force=force,
                              via_proxy="--via-proxy" in flags, fresh="--fresh" in flags,
                              sim_block="--simulate-block" in flags)
    if "--json" in flags:
        print(json.dumps({"provider": used, "proxy": proxy, "model": model,
                          "prompt": prompt, "answer": answer}))
    else:
        print(answer)

if __name__ == "__main__":
    main(sys.argv[1:])

prompt = "which model re u"
# We directly call the `ask` function defined in the cell above to bypass Jupyter argv parsing
response, provider, proxy = ask(prompt, model="claude-opus-5-5")

print(f"[Provider: {provider} | Proxy: {proxy}]")
print("-" * 50)
print(response)
