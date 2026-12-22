from pathlib import Path
import os, json, secrets, subprocess as sp
from pymongo import MongoClient
from dotenv import dotenv_values
if not __debug__: raise SystemExit("Require normal Python checks")
from ports import box, profile, sql_port, mongo_port
assert (box/"profile").read_text() == profile
s = Path("backend/server")
x = json.loads((box/"private.json").read_text())
assert dotenv_values(s/".env")["MYSQL_PASSWORD"] == x["app"]
c = dotenv_values(s/".env")
assert (c["MYSQL_HOST"], c["MYSQL_PORT"], c["MYSQL_DATABASE"]) == ("127.0.0.1", str(sql_port), "crypto_platform")
assert not (s/".env.local").exists() and not (s/"Server_3/.env.local").exists()
assert c["MONGO_DB"] == "secure_blockchain"
for uri, name, key in [(c["MONGO_URI"], "secure_blockchain", "ledger"),
                       (dotenv_values(s/"Server_3/.env")["SERVER3_MONGO_URI"], "Crypto_data", "market")]:
    assert uri == f"mongodb://localuser:{x[key]}@127.0.0.1:{mongo_port}/{name}?authSource={name}&directConnection=true"
assert not any(k.startswith(("MYSQL_", "ADMIN_", "MONGO", "SERVER3_")) for k in os.environ)
assert not (box/"ready").exists()
assert box.stat().st_mode & 0o077 == 0
assert not os.environ.get("CONTROLLED_STARTUP")
assert not os.environ.get("DOTENV_CONFIG_PATH")
for port, pid in [(sql_port, "sql.pid"), (mongo_port, "mongo.pid")]:
    pid = (box/pid).read_text().strip()
    out = sp.check_output(["/usr/sbin/lsof","-nP","-iTCP:"+str(port),"-sTCP:LISTEN","-Fpn"],text=True)
    assert pid.isdecimal()
    files = sp.check_output(["/usr/sbin/lsof", "-p", pid, "-Fn"], text=True).splitlines()
    marker = box/("sql/ibdata1" if port == sql_port else "mongo/WiredTiger.wt")
    assert "n"+str(marker) in files
    assert {l for l in out.splitlines() if not l.startswith("f")} == {"p"+pid, "n127.0.0.1:"+str(port)}

url = f"mongodb://127.0.0.1:{mongo_port}/?directConnection=true"
with MongoClient(url) as m:
    m.admin.command("createUser", "bootstrap", pwd=x["mgAdmin"], roles=["root"])
with MongoClient(url, username="bootstrap", password=x["mgAdmin"], authSource="admin") as m:
    assert Path(m.admin.command("getCmdLineOpts")["parsed"]["storage"]["dbPath"]) == box/"mongo"
    for db, role in [("secure_blockchain","ledger"),("Crypto_data","market")]:
        assert not m[db].list_collection_names()
        m[db].command("createUser","localuser",pwd=x[role],roles=["readWrite"])

def run(cmd, **env):
    p = sp.run(cmd, cwd=s, env=dict(os.environ, **env), capture_output=True)
    if p.returncode:
        raise RuntimeError("Provisioning failed. Stop and inspect the private environment.")
run(["node","src/db/runMigrations.js"], MYSQL_MIGRATE_USER="crypto_migrate",
    MYSQL_MIGRATE_PASSWORD=x["ddl"], ADMIN_SEED_EMAIL="reviewer@example.invalid",
    ADMIN_SEED_PHONE="15550109"+str(100+secrets.randbelow(900)), ADMIN_SEED_PASSWORD=x["reviewer"])
# Index maintenance only. Neither server entry point is imported here.
run(["node","-e","""
const core = require('./src/config/mongo')
const create = require('node:module').createRequire(process.cwd()+'/Server_3/package.json')
const mg = create('mongoose')
mg.set('autoIndex',false)
mg.set('autoCreate',false)
async function setup() {
  const db = await core.connectMongo()
  for (const n of ['ledger_cursors','audit_cursors']) await db.createCollection(n)
  await core.closeMongo()
  const conf = require('dotenv').parse(require('fs').readFileSync('Server_3/.env'))
  await mg.connect(conf.SERVER3_MONGO_URI)
  for (const n of ['backtest','candle','marketSymbol','news','order','syncState','trade','watchlist']) {
    const model = create('./models/'+n)
    await model.createCollection()
    await model.createIndexes()
  }
  await mg.disconnect()
}
setup().catch(()=>process.exit(1))
"""], CONTROLLED_STARTUP="")
(box/"ready").touch(exist_ok=False)
