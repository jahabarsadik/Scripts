// Per-server settings and secrets come from one .env file in this folder (backend/src/config/), not from config.js.
// The file is chosen from this server's hostname (environmentForHost):
//   x01scbgm*  -> UAT   -> .env.uat
//   x01gcbgm*  -> PROD  -> .env.prod
//   anything else (e.g. a developer Mac) -> LOCAL -> .env
// (When that file is missing, .env is used.) Each file holds that environment's settings AND secrets, so none of them
// is in git or copied by deploy.sh: copy .env.uat / .env.prod to the servers by hand (permission 600).
//   KEY=value            one per line; # starts a comment line; blank lines are skipped
//   KEY="value"          double quotes: \n, \t, \" and \\ are understood
//   KEY='value'          single quotes: taken exactly as written
//   export KEY=value     "export " in front is allowed
// A variable already set in the environment (e.g. by pm2 or the shell) wins over the file.
// A key written twice: the last value wins, but an empty line (KEY=) never wipes out a value given earlier; the
// backend warns about repeated keys at startup (duplicates()).
// ENV_FILE=/path/to/file uses another file instead (any server).
//   env('DB_PASSWORD')            -> the value, or '' when not set
//   env('HTTPS_PORT', '60443')    -> the value, or the fallback
const fs = require('fs');
const os = require('os');
const path = require('path');

// Environment of this server from its hostname (also used by config.js)
function environmentForHost(hostname) {
  const h = String(hostname || '').toLowerCase();
  if (h.startsWith('x01scbgm')) return 'UAT';
  if (h.startsWith('x01gcbgm')) return 'PROD';
  return 'LOCAL';
}
const FILE_FOR = { UAT: '.env.uat', PROD: '.env.prod', LOCAL: '.env' };

// The file to read: ENV_FILE, else this environment's file, else .env
function chooseFile() {
  if (process.env.ENV_FILE) return process.env.ENV_FILE;
  const own = path.join(__dirname, FILE_FOR[environmentForHost(os.hostname())]);
  return fs.existsSync(own) ? own : path.join(__dirname, '.env');
}
const FILE = chooseFile();

const repeated = new Set(); // keys written more than once in the file (names only)
function parse(text) {
  const out = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    let v = m[2];
    if (v.startsWith('"')) {
      const end = v.lastIndexOf('"');
      v = (end > 0 ? v.slice(1, end) : v.slice(1)).replace(/\\(.)/g, (x, c) => ({ n: '\n', t: '\t', r: '\r' }[c] ?? c));
    } else if (v.startsWith("'")) {
      const end = v.lastIndexOf("'");
      v = end > 0 ? v.slice(1, end) : v.slice(1);
    } else {
      v = v.startsWith('#') ? '' : v.replace(/\s+#.*$/, '').trim(); // unquoted: a "#" after a space starts a comment
    }
    if (m[1] in out) repeated.add(m[1]);
    if (v === '' && out[m[1]]) continue; // an empty repeat does not clear an earlier value
    out[m[1]] = v;
  }
  return out;
}

let loaded = false;
const fromEnvironment = new Set(); // keys the environment (pm2 / shell) set before the file was read
function load() {
  if (loaded) return;
  loaded = true;
  if (!fs.existsSync(FILE)) return; // nothing to load: env() returns '' (config.js then says what is missing)
  repeated.clear();
  const vars = parse(fs.readFileSync(FILE, 'utf8'));
  for (const [k, v] of Object.entries(vars)) {
    if (process.env[k] !== undefined) fromEnvironment.add(k);
    else if (v !== '') process.env[k] = v;
  }
}

/** Keys written more than once in the file (names only, for a startup warning) */
const duplicates = () => (load(), [...repeated]);
/** Was this key set by the environment (pm2 / shell) instead of the file? */
const fromEnv = (name) => (load(), fromEnvironment.has(name));

function env(name, fallback = '') {
  load();
  const v = process.env[name];
  return v === undefined || v === '' ? fallback : v;
}

module.exports = { env, envFile: FILE, parse, environmentForHost, duplicates, fromEnv };
