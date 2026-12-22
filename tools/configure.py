from pathlib import Path
from ports import profiles, profile, sql_port, mongo_port, ml_port, core_port, market_port, web_port
import base64, json, os, secrets, socket
if not __debug__: raise SystemExit("Require normal Python checks")
os.umask(0o077)
s = Path("backend/server")
home = Path(os.environ["BOX"]).resolve()
assert home.is_dir() and not list(home.iterdir()) and len(str(home)) < 85
dirs = [s, s/"Server_3", s/"ml_service", Path("frontend")]
for d in dirs:
    assert (d/".env.example").is_file() and not list(d.glob(".env*local"))
    assert not (d/".env").exists()
assert home.stat().st_mode & 0o077 == 0
for port in profiles[profile]:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", port))

def put(p, value):
    with p.open("x") as f:
        f.write(value)

names = "root ddl app mgAdmin ledger market access refresh salt mlKey marketKey executor reviewer"
x = {n: secrets.token_hex(24) for n in names.split()}
put(home/"profile", profile)
put(home/"private.json", json.dumps(x))
(home/"mongo").mkdir()
(home/"keys").mkdir()
with (home/"keys/v1.key").open("xb") as f:
    f.write(secrets.token_bytes(32))
put(home/"first.sql", f"""ALTER USER 'root'@'localhost' IDENTIFIED BY '{x['root']}';
CREATE DATABASE crypto_platform CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
CREATE USER 'crypto_app'@'127.0.0.1' IDENTIFIED BY '{x['app']}';
GRANT SELECT, INSERT, UPDATE, DELETE ON crypto_platform.* TO 'crypto_app'@'127.0.0.1';
CREATE USER 'crypto_migrate'@'127.0.0.1' IDENTIFIED BY '{x['ddl']}';
GRANT ALL ON crypto_platform.* TO 'crypto_migrate'@'127.0.0.1';
""")

def uri(db, role):
    return f"mongodb://localuser:{x[role]}@127.0.0.1:{mongo_port}/{db}?authSource={db}&directConnection=true"

def fill(folder, **values):
    lines = []
    for line in (folder/".env.example").read_text().splitlines():
        key = line.split("=", 1)[0]
        if key in values:
            line = f"{key}={values.pop(key)}"
        lines.append(line)
    assert not values
    put(folder/".env", "\n".join(lines)+"\n")

a, c, ml, ui = [f"http://127.0.0.1:{p}" for p in (core_port,market_port,ml_port,web_port)]
shared = dict(JWT_ACCESS_SECRET=x["access"], INTERNAL_EXECUTOR_KEY=x["executor"],
              PERSON_A_BASE_URL=a, CORS_ORIGINS=ui, MARKET_DATA_SERVICE_API_KEY=x["marketKey"])
fill(s, **shared, PORT=core_port, MYSQL_PORT=sql_port, MYSQL_PASSWORD=x["app"],
     MONGO_URI=uri("secure_blockchain","ledger"), JWT_REFRESH_SECRET=x["refresh"],
     KYC_DOC_NUMBER_SALT=x["salt"], KYC_FILE_KEY_DIR=home/"keys",
     KYC_DOC_ENC_KEY_BASE64=base64.b64encode(secrets.token_bytes(32)).decode(),
     ML_SERVICE_URL=ml, ML_SERVICE_API_KEY=x["mlKey"], MARKET_DATA_SERVICE_URL=c)
fill(dirs[1], **shared, PORT=market_port, SERVER3_MONGO_URI=uri("Crypto_data","market"))
fill(dirs[2], ML_SERVICE_API_KEY=x["mlKey"], MARKET_DATA_SERVICE_URL=c,
     MARKET_DATA_SERVICE_API_KEY=x["marketKey"], UVICORN_PORT=ml_port)
fill(dirs[3], VITE_API_A_BASE_URL=a, VITE_API_C_BASE_URL=c)
