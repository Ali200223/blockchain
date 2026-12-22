const fs = require("node:fs");
const path = require("node:path");

function requireTest(condition) {
  if (!condition) throw new Error("Disposable smoke database not verified");
}

// No TCP, no application environment, no pooled reconnect or database reset.
// The disposable server is provisioned and destroyed by the fixture owner.
function config(env) {
  const { SMOKE_SOCKET: socketPath, SMOKE_DATABASE: database, SMOKE_USER: user,
    SMOKE_PASSWORD: password, SMOKE_SERVER_UUID: uuid } = env;
  requireTest(env.NODE_ENV === "test" && env.SMOKE_DISPOSABLE === "yes");
  requireTest(!Object.keys(env).some(k => /^(MYSQL_|DATABASE_URL$|SMOKE_(HOST|PORT|URL))/.test(k)));
  requireTest(/^smoke_[a-f0-9]{12}$/.test(database) && user === database);
  requireTest(typeof password === "string" && password.trim().length >= 32);
  requireTest(/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(uuid));
  requireTest(typeof socketPath === "string" && path.isAbsolute(socketPath)
    && fs.realpathSync(socketPath) === socketPath && fs.lstatSync(socketPath).isSocket());
  const parent = fs.statSync(path.dirname(socketPath));
  requireTest(parent.uid === process.getuid() && (parent.mode & 0o077) === 0);
  return { socketPath, database, user, password, namedPlaceholders: true };
}

async function openDisposable(env) {
  let connection;
  try {
    const options = config(env);
    connection = await require("mysql2/promise").createConnection(options);
    const [[row]] = await connection.query(
      "SELECT DATABASE() db, CURRENT_USER() account, @@server_uuid uuid, " +
      "@@socket sock, @@skip_networking isolated, @@datadir data_dir"
    );
    requireTest(row.db === options.database && row.account === options.user + "@localhost"
      && row.uuid === env.SMOKE_SERVER_UUID && row.sock === options.socketPath && row.isolated === 1
      && fs.realpathSync(row.data_dir) === path.join(path.dirname(row.sock), "sql"));
    const [[counts]] = await connection.query(
      "SELECT (SELECT COUNT(*) FROM users) users_count, (SELECT COUNT(*) FROM schema_migrations) migrations"
    );
    requireTest(Number(counts.users_count) === 0 && Number(counts.migrations) === 16);
    // Sequential tests share the exact verified connection.
    connection.release = () => {}; // Only the suite owner closes this connection.
    return {
      execute: connection.execute.bind(connection),
      query: connection.query.bind(connection),
      getConnection: async () => connection,
      end: () => connection.end(),
    };
  } catch {
    connection?.destroy();
    throw new Error("Disposable smoke database not verified");
  }
}

module.exports = { openDisposable };
