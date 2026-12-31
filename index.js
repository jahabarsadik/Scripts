const fs = require('fs');
const path = require('path');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');

const config = require('./config/config');
const { query } = require('./services/db');
const logger = require('./services/logger');

logger.captureConsole(); // console output also goes to logs/backend-access|error-YYYYMMDD.log
const { requireModule, requireAdmin } = require('./middleware/auth');
const { MODULES } = require('./config/modules');
const createUsersRouter = require('./routes/cbgm/users');

if (!config.auth.jwtSecret) {
  console.error(`config.js: auth.jwtSecret is empty for the ${config.environment} environment. Set a long random string.`);
  process.exit(1);
}

const app = express();
// Client IP without the IPv6 prefix: Node listens on IPv6, so IPv4 users arrive as "::ffff:10.1.2.3".
// Set first, so the logs (morgan, /api/logs) and the IP columns saved by the CBGM pages get "10.1.2.3".
app.use((req, res, next) => {
  const ip = String(req.ip || req.socket?.remoteAddress || '').replace(/^::ffff:/i, '');
  Object.defineProperty(req, 'ip', { value: ip, configurable: true });
  next();
});
app.use(helmet());
app.use(cors({ origin: config.clientOrigin })); // the React dev server (frontend port)
app.use(express.json({ limit: '1mb' }));
app.use(morgan('dev')); // terminal
// logs/backend-access-YYYYMMDD.log: one line per request
app.use(morgan(':remote-addr :method :url :status :res[content-length] - :response-time ms ":user-agent"', {
  stream: logger.httpStream,
  skip: (req) => req.originalUrl.startsWith('/api/logs'), // browser log uploads are in the frontend log
}));

// Health check (e.g. for GTM): 'ok' only when the database answers too; otherwise 503, so traffic can go to the other server
app.get('/api/health', async (req, res) => {
  try {
    await Promise.race([query('SELECT 1'), new Promise((_, no) => setTimeout(() => no(new Error('timeout')), 5000))]);
    res.json({ status: 'ok', db: 'ok' });
  } catch (err) {
    res.status(503).json({ status: 'error', db: err.code || err.message });
  }
});
app.use('/api/auth', require('./routes/auth'));
app.use('/api/logs', require('./routes/logs')); // browser events -> logs/frontend-access|error-YYYYMMDD.log

// /SRE module: users are checked in pm_users (`1bank_id`, valid_id = 1)
const sre = express.Router();
sre.use(requireModule('sre'));
sre.use('/tickets/:ticketNumber/action-items', require('./routes/sre/ticketActionItems')); // pm_problem_action_items
sre.use('/action-items', require('./routes/sre/actionItems')); // All / My Action Items (mine: update only)
sre.use('/tickets/:ticketNumber/attachments', require('./routes/sre/attachments')); // files in Attachment/SRE/<ticket_number>/
sre.use('/tickets', require('./routes/sre/tickets'));
sre.use('/reports', require('./routes/sre/reports')); // Incident Management > Reports
sre.use('/incident-metrics', require('./routes/sre/incidentMetrics'));
sre.use('/change-metrics', require('./routes/sre/changeMetrics'));
sre.use('/batch-reports', require('./routes/sre/batchReports')); // Download Report buttons: .xlsx files made by batch jobs (Reports/)
sre.use('/links', require('./routes/sre/links')); // menu links to other sites (e.g. Infra Health Status), from config.js
sre.use('/infra/capacity-review', require('./routes/sre/capacityReview')); // Infra Ops > Capacity Review Daily/Weekly (c2e_infra_metrics_*)
sre.use('/infra/capacity', require('./routes/sre/capacity')); // Infra Ops > Capacity Review Overview (Input/ JSON files) // SRE Metrics > Change Metrics (c2e_sre_change_metrics) // SRE Metrics > Incident Metrics (SL1-3)
sre.use('/p99/weekly', require('./routes/sre/p99Weekly')); // P99 Service Metrics > Weekly P99 Dashboard (es_weekly_records)
sre.use('/p99/onboarded', require('./routes/sre/p99Onboarded')); // P99 Service Metrics > Onboarded P99 Services
sre.use('/p99', require('./routes/sre/p99')); // SRE Metrics > P99 Service Metrics > Service Availability
sre.use('/adr/reports', require('./routes/sre/adrReports')); // ADR Reports: Excel (projects + action items)
sre.use('/adr/review', require('./routes/sre/adrReview')); // ADR Review: review fields + action items (c2e_change_adr_items)
sre.use('/adr', require('./routes/sre/adr')); // ADR: New Schedule, Calendar, Freeze Dates
sre.use('/admin/incident-masters', requireAdmin, require('./routes/sre/incidentMasters')); // Admin > Incident Management: Platform Owner, Business Journey Impacted
sre.use('/users', requireAdmin, require('./routes/sre/users')); // Admin > Create User / User Management (SRE admins only)
app.use('/api/sre', sre);

// /CBGM module: users in the table set in userTables.cbgm (config.js)
const cbgm = express.Router();
cbgm.use(requireModule('cbgm'));
cbgm.use(require('./services/cbgm/cbgmRole').viewerGuard); // CBGM role VIEWER: view only (services/cbgm/cbgmRole.js)
cbgm.use('/overview', require('./routes/cbgm/overview'));
cbgm.use('/alert-requests', require('./routes/cbgm/alertRequests'));
cbgm.use('/onboard', require('./routes/cbgm/onboard')); // Onboard New Alerts -> alert_onboard_request
cbgm.use('/tier2', require('./routes/cbgm/tier2')); // Tier-2 Journey (c2e_mtj_journey_app)
cbgm.use('/blackout', require('./routes/cbgm/blackout'));
cbgm.use('/threshold', require('./routes/cbgm/threshold'));
cbgm.use('/sop', require('./routes/cbgm/sop'));
cbgm.use('/my-approvals', require('./routes/cbgm/myApprovals'));
cbgm.use('/my-requests', require('./routes/cbgm/myRequests'));
cbgm.use('/reports', require('./routes/cbgm/reports'));
cbgm.use('/users', requireAdmin, createUsersRouter(MODULES.cbgm));
cbgm.use('/sre-leads', requireAdmin, require('./routes/cbgm/sreLeads'));
cbgm.use('/kill-switch', requireAdmin, require('./routes/cbgm/killSwitch')); // CBGM admins (cbgm_admin_users) only
cbgm.use('/alert-config', requireAdmin, require('./routes/cbgm/alertConfig')); // Admin > Alert Config: CBGM admins only
cbgm.use('/alert-disable', requireAdmin, require('./routes/cbgm/alertDisable')); // Admin > Alert Config > Disable Alert Permanently
app.use('/api/cbgm', cbgm);

app.use('/api', (req, res) => res.status(404).json({ message: 'Not found' }));

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ message: 'Internal server error' });
});

// Environments with an `https` section in config.js (UAT, PROD) must run on HTTPS;
// environments without one (LOCAL) run on plain HTTP.
const { certFile, keyFile, caFile, passphrase } = config.https || {};
const useHttps = Boolean(config.https);
const scheme = useHttps ? 'https' : 'http';
// Address shown in the start-up messages: this server's hostname in UAT / PROD, localhost on a developer machine
const publicHost = config.environment === 'LOCAL' ? 'localhost' : config.hostname;
if (useHttps && (!certFile || !keyFile)) {
  console.error(
    `config.js: HTTPS is required in the ${config.environment} environment. ` +
      `Set https.certFile (SSL certificate) and https.keyFile (SSL private key): file names in the ssl folder.`
  );
  process.exit(1);
}

function readCertFile(label, file) {
  try {
    return fs.readFileSync(file);
  } catch (err) {
    console.error(
      `config.js: https.${label} "${file}" could not be read (${err.code || err.message}). ` +
        `Put the certificate files in the ssl folder (${config.sslDir}) with the names set in config.js.`
    );
    process.exit(1);
  }
}

if (useHttps && caFile && !fs.existsSync(caFile)) console.warn(`HTTPS: chain certificate ${caFile} not found; starting without it`);
const tlsOptions = useHttps
  ? {
      cert: readCertFile('certFile', certFile),
      key: readCertFile('keyFile', keyFile),
      // Chain / intermediate certificate: optional, skipped when the file is not in ssl/
      ...(caFile && fs.existsSync(caFile) ? { ca: readCertFile('caFile', caFile) } : {}),
      ...(passphrase ? { passphrase } : {}),
    }
  : null;
const createServer = (handler) => (useHttps ? require('https').createServer(tlsOptions, handler) : require('http').createServer(handler));

// 1) API (ports.api)
const servers = []; // closed on shutdown (graceful below)
const apiServer = createServer(app);
servers.push(apiServer);
apiServer.listen(config.ports.api, () => {
    console.log(`SRE Portal API listening on ${scheme}://${publicHost}:${config.ports.api} (environment ${config.environment}, settings from ${path.basename(require('./config/env').envFile)})`);
    // Login mode: SSO_CHECK true = single sign-on (needs the SSO_* settings), false = 1bank ID / password page
    const ssoInfo = require('./services/sso');
    const envInfo = require('./config/env');
    const dup = envInfo.duplicates();
    if (dup.length) console.warn(`${path.basename(envInfo.envFile)}: these keys are written more than once (the last non-empty value is used): ${dup.join(', ')}`);
    if (envInfo.fromEnv('SSO_CHECK')) console.warn(`SSO_CHECK comes from the environment (pm2 / shell), not from ${path.basename(envInfo.envFile)}: the file's value is not used`);
    if (!ssoInfo.enabled()) console.log('Login: 1bank ID / password page (SSO_CHECK is off)');
    else if (ssoInfo.missing()) console.error(`Login: SSO_CHECK is on, but single sign-on cannot start: ${ssoInfo.missing()}`);
    else console.log(`Login: single sign-on via ${ssoInfo.urls().authorize}`);
});

// 2) Web (ports.web): the built React app (npm run build -> frontend/dist) plus the same /api, on one port
const webRoot = path.resolve(config.webRoot);
if (fs.existsSync(path.join(webRoot, 'index.html'))) {
  const web = express();
  web.use(app); // /api/...; anything else falls through to the React files below
  // A new build is used at once, without a restart: files are read from frontend/dist on each request.
  // index.html is always re-checked by browsers (a new build shows on the next page load); assets/ have content
  // hashes in their names, so they can be cached for long.
  const noCache = (res) => res.set('Cache-Control', 'no-cache');
  web.use(
    express.static(webRoot, {
      index: false,
      setHeaders: (res, file) => {
        if (/[\\/]assets[\\/]/.test(file)) res.set('Cache-Control', 'public, max-age=31536000, immutable');
        else noCache(res);
      },
    })
  );
  web.get('*', (req, res) => {
    noCache(res);
    res.sendFile(path.join(webRoot, 'index.html')); // client-side routes (/CBGM/...)
  });
  const webServer = createServer(web);
  servers.push(webServer);
  webServer.listen(config.ports.web, () =>
    console.log(`SRE Portal web (built frontend) on ${scheme}://${publicHost}:${config.ports.web}`)
  );
} else {
  console.log(`Web port ${config.ports.web} not started: no ${webRoot}/index.html (run npm run build in frontend/)`);
}

// Graceful shutdown (pm2 restart / stop, also after a deploy): stop taking new connections, let requests in progress
// finish (at most 10 s), then exit
let stopping = false;
function shutdown(signal) {
  if (stopping) return;
  stopping = true;
  console.log(`${signal}: finishing requests in progress, then stopping`);
  setTimeout(() => process.exit(0), 10000).unref();
  let open = servers.length;
  if (!open) process.exit(0);
  for (const s of servers) {
    s.close(() => { if (--open === 0) process.exit(0); });
    if (s.closeIdleConnections) s.closeIdleConnections(); // keep-alive connections with nothing running
  }
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
