// Login by OAuth2 / OpenID Connect single sign-on (config.js SSO_CHECK true), instead of the 1bank ID / password page:
//   1. /SRE or /CBGM without a session -> POST /api/auth/sso/start -> the browser goes to AUTHORIZE_URL
//      (authorizeUrl: response_type=code, client_id, redirect_uri, scope, state, nonce).
//   2. The SSO server does the login and the CyberSecure push (Approve / Reject), then sends the browser back to
//      REDIRECT_URI (the portal page /sso/callback) with ?code=&state= (or ?error=access_denied).
//   3. POST /api/auth/sso/callback: the code is swapped for tokens at TOKEN_URL (exchange), the ID token checked at
//      IDTOKEN_INFO_URL (idTokenInfo); its 1bank ID must be an active user in the module's table. Then the session.
//   4. Log out: the access token is revoked at BASE_OAUTH_URL + REVOKE_PATH (revoke).
// SSO_CHECK false: LDAP, then the module's user table (POST /api/auth/login); nothing here is used.
// Settings: config.js sso (from .env: SSO_BASE_OAUTH_URL, SSO_CLIENT_ID, SSO_CLIENT_SECRET, SSO_REDIRECT_URI, ...).
// Addresses: BASE_OAUTH_URL + /authorize, /access_token, /idtokeninfo, REVOKE_PATH (default /token/revoke).
const crypto = require('crypto');
const https = require('https');
const http = require('http');
const config = require('../config/config');

const s = () => config.sso || {};
const enabled = () => config.SSO_CHECK === true;
const base = () => String(s().BASE_OAUTH_URL || '').replace(/\/+$/, '');
const urls = () => ({
  authorize: `${base()}/authorize`,
  token: `${base()}/access_token`,
  idTokenInfo: `${base()}/idtokeninfo`,
  revoke: `${base()}/${String(s().REVOKE_PATH || '/token/revoke').replace(/^\/+/, '')}`,
});

/** What is missing in the .env file for SSO ('' when complete), named as the .env keys */
function missing() {
  const need = ['BASE_OAUTH_URL', 'CLIENT_ID', 'CLIENT_SECRET', 'REDIRECT_URI'].filter((k) => !String(s()[k] || '').trim());
  return need.length ? `${need.map((k) => `SSO_${k}`).join(', ')} not set in ${require('path').basename(require('../config/env').envFile)}` : '';
}

/** The address the browser is sent to for the SSO login. sso.AUTHORIZE_PARAMS: extra parameters the SSO team gives
 *  for the CyberSecure push journey, e.g. { service: 'PushOnly' } or { acr_values: 'push' }. */
function authorizeUrl(state, nonce) {
  const q = new URLSearchParams({
    response_type: 'code',
    client_id: s().CLIENT_ID,
    redirect_uri: s().REDIRECT_URI,
    scope: s().SCOPE || 'openid',
    state,
    nonce,
    ...Object.fromEntries(Object.entries(s().AUTHORIZE_PARAMS || {}).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => [k, String(v)])),
  });
  return `${urls().authorize}?${q}`;
}

// A form POST to the SSO server -> { status, body (parsed JSON or text) }
function post(url, form) {
  const u = new URL(url);
  const data = new URLSearchParams(form).toString();
  const headers = { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json', 'Content-Length': Buffer.byteLength(data) };
  // Client authentication: 'post' (client_id / client_secret in the form, default) or 'basic' (Authorization header)
  if ((s().CLIENT_AUTH || 'post') === 'basic') {
    headers.Authorization = `Basic ${Buffer.from(`${encodeURIComponent(s().CLIENT_ID)}:${encodeURIComponent(s().CLIENT_SECRET)}`).toString('base64')}`;
  }
  const lib = u.protocol === 'http:' ? http : https;
  return new Promise((resolve, reject) => {
    const req = lib.request({
      method: 'POST',
      hostname: u.hostname,
      port: u.port || undefined,
      path: u.pathname + u.search,
      headers,
      rejectUnauthorized: s().rejectUnauthorized === true, // true in config.js = verify the SSO server's certificate
      timeout: Number(s().timeoutMs) || 15000,
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let body = text;
        try { body = JSON.parse(text); } catch { /* not JSON */ }
        resolve({ status: res.statusCode, body });
      });
    });
    req.on('timeout', () => req.destroy(new Error('the SSO server did not answer in time')));
    req.on('error', reject);
    req.end(data);
  });
}
const clientForm = () => ((s().CLIENT_AUTH || 'post') === 'post' ? { client_id: s().CLIENT_ID, client_secret: s().CLIENT_SECRET } : { client_id: s().CLIENT_ID });
const why = (r) => (r.body && typeof r.body === 'object' ? r.body.error_description || r.body.error || '' : '');

/** Authorization code -> { access_token, id_token, ... } (throws when refused) */
async function exchange(code) {
  const r = await post(urls().token, { grant_type: 'authorization_code', code, redirect_uri: s().REDIRECT_URI, ...clientForm() });
  if (r.status !== 200 || !r.body || !r.body.access_token) throw new Error(`access token request refused (HTTP ${r.status}${why(r) ? `: ${why(r)}` : ''})`);
  return r.body;
}

/** ID token -> its claims (sub, nonce, ...), checked by the SSO server (throws when not valid) */
async function idTokenInfo(idToken) {
  const r = await post(urls().idTokenInfo, { id_token: idToken, ...clientForm() });
  if (r.status !== 200 || !r.body || typeof r.body !== 'object' || r.body.error) throw new Error(`ID token not valid (HTTP ${r.status}${why(r) ? `: ${why(r)}` : ''})`);
  return r.body;
}

/** Revoke an access token (log out); errors are only logged */
async function revoke(token) {
  try {
    const r = await post(urls().revoke, { token, ...clientForm() });
    if (r.status !== 200) console.error(`SSO revoke: HTTP ${r.status}${why(r) ? ` ${why(r)}` : ''}`);
  } catch (e) {
    console.error(`SSO revoke: ${e.message}`);
  }
}

/** The 1bank ID in the ID token claims (config.js sso.USER_CLAIM, default 'sub') */
const userOf = (claims) => String(claims[s().USER_CLAIM || 'sub'] || '').trim().toLowerCase();

/** Name and email from the /idtokeninfo claims (ForgeRock AM: givenName, sn, mail; OIDC: given_name, family_name, email),
 *  for cbgm_portal_users */
const profileOf = (claims) => ({
  firstName: claims.givenName || claims.given_name || '',
  lastName: claims.sn || claims.surname || claims.family_name || '',
  email: claims.mail || claims.email || '',
});

// The access token rides in the session token, encrypted (AES-256-GCM, key from auth.jwtSecret), so either server
// behind GTM can revoke it at log out without keeping any state.
const key = () => crypto.createHash('sha256').update(`${config.auth.jwtSecret}:sso-access-token`).digest();
function seal(text) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const enc = Buffer.concat([c.update(String(text), 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), enc]).toString('base64url');
}
function unseal(sealed) {
  try {
    const b = Buffer.from(String(sealed), 'base64url');
    const d = crypto.createDecipheriv('aes-256-gcm', key(), b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
  } catch {
    return '';
  }
}

module.exports = { enabled, missing, urls, authorizeUrl, exchange, idTokenInfo, revoke, userOf, profileOf, seal, unseal };
