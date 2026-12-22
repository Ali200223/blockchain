"""Opt-in synthetic registration in the isolated profile only."""
from pathlib import Path
import json, os, secrets, subprocess
from urllib.request import build_opener, ProxyHandler, Request
from urllib.error import HTTPError
from ports import box, profile, core_port, market_port, web_port, ml_port

if not __debug__ or profile != "isolated" or (box/"profile").read_text() != profile or not (box/"ready").is_file():
    raise SystemExit("Require the isolated fixture")
for port, filename in ((13306, "sql.pid"), (37017, "mongo.pid")):
    pid = (box/filename).read_text().strip()
    assert subprocess.check_output(["/usr/sbin/lsof", "-nP", f"-iTCP:{port}", "-sTCP:LISTEN", "-t"], text=True).strip() == pid
client = build_opener(ProxyHandler({}))

def fetch(port, path, body=None, token=None, expected=200):
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = "Bearer " + token
    data = json.dumps(body).encode() if body is not None else None
    try:
        with client.open(Request(f"http://127.0.0.1:{port}"+path, data, headers), timeout=12) as res:
            assert res.status == expected
            return res.read() if port == web_port else json.loads(res.read())
    except HTTPError as exc:
        assert exc.code == expected, (path, exc.code)

assert b"15001" in fetch(web_port, "/src/api/apiClient.js")
assert fetch(core_port, "/health/deep") == {"ok": True, "mysql": "ok", "mongo": "ok"}
assert fetch(ml_port, "/health")["ok"]
assert fetch(market_port, "/health")["status"] == "ok"
digest = Path("backend/server/ml_service/models/forecast-active").read_text().strip()
for role in ("admin", "user"):
    if role == "admin":
        data = dict(email="reviewer@example.invalid", password=json.loads((box/"private.json").read_text())["reviewer"])
    else:
        data = dict(email=secrets.token_hex(8)+"@example.invalid", password=secrets.token_hex(22))
        fetch(core_port, "/api/auth/register", dict(data, phone="1555010"+str(1000+secrets.randbelow(9000))), expected=201)
    tokens = fetch(core_port, "/api/auth/login", data)["tokens"]
    access = tokens["access"]
    assert fetch(core_port, "/api/auth/me", token=access)["user"]["role"] == role
    assert fetch(core_port, "/api/ml/forecast-models", token=access) == {"horizons":[1, 6, 12, 24, 48], "version":digest}
    assert fetch(market_port, "/api/watchlist", token=access) == []
    fetch(core_port, "/api/auth/logout", {"refresh":tokens["refresh"]})
    fetch(market_port, "/api/watchlist", token=access, expected=401)
print("Health, UI configuration, registration, both roles, five model horizons, watchlists and revocation passed.")

