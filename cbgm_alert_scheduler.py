#!/usr/bin/env python3
"""
cbgm_alert_scheduler.py - carry out the CBGM Alert Enable/Disable Requests when their time comes. Run from cron
every 5 minutes.

Reads cbgm_alert_request (with its alert in alert_criteria) and, for each request that is due:

  request_start_date and request_end_date set (a disable request), update_status Queue, request_start_date <= now
      -> alert_criteria.requiresnocupdate = 0, update_status = 'Partial Completed'    email: the alert is DISABLED
  update_status Partial Completed, request_end_date <= now
      -> alert_criteria.requiresnocupdate = 1, update_status = 'Done'                 email: the alert is ENABLED
  request_start_date set, request_end_date empty (an enable request), update_status Queue, request_start_date <= now
      -> alert_criteria.requiresnocupdate = 1, update_status = 'Done'                 email: the alert is ENABLED

(A disable request whose end has also passed - e.g. the job was not running - is disabled and enabled in the same run.)
Every change is in one transaction per request, and only when the request still has the expected status. Each
change is emailed To the requester and the App Code's SRE Leads (cbgm_sre_lead_apps), Cc mail.cbgmDelegates, from
mail.cbgmFrom - sent like the portal's own emails: delivered with sendmail in the environments of mail.deliverIn
(PROD), saved as an .eml file in the logs folder elsewhere (UAT / LOCAL).

Settings: database, mail and logs folder come from the portal's config.js (backend/src/config/config.js, this
server's environment, chosen by hostname as the portal does), read with Node. Only the few settings below are here.

Usage:
  python3 scripts/standalone/cbgm_alert_scheduler.py              carry out the due requests
  python3 scripts/standalone/cbgm_alert_scheduler.py --dry-run    only show what would be done (nothing changed or sent)
  python3 scripts/standalone/cbgm_alert_scheduler.py --verbose    also log runs with nothing to do

Cron (crontab -e, as the portal user):
  */5 * * * * /usr/bin/python3 /CBGM/SREPORTAL/scripts/standalone/cbgm_alert_scheduler.py >/dev/null 2>&1

Log: <logs folder>/cbgm-alert-scheduler-YYYYMMDD.log (only runs that changed something, or with errors).
Needs Python 3.6+, Node (to read config.js) and:  pip install mysql-connector-python
Exit codes: 0 done, 1 setup problem (config.js, database), 2 some requests failed (the others were done).
"""

import argparse
import datetime
import fcntl
import html
import json
import os
import re
import subprocess
import sys
import uuid
import socket
from email.message import EmailMessage
from email.utils import formatdate, getaddresses

# ---------- this server's .env file (the same file the portal reads, chosen from the hostname as env.js does) ----------
# backend/src/config/.env.uat (x01scbgm*), .env.prod (x01gcbgm*), else .env. An environment variable with the same name wins.
_CONFIG_DIR = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'backend', 'src', 'config'))


def _env_file():
    if os.environ.get('ENV_FILE'):
        return os.environ['ENV_FILE']
    host = socket.gethostname().lower()
    name = '.env.uat' if host.startswith('x01scbgm') else '.env.prod' if host.startswith('x01gcbgm') else '.env'
    path = os.path.join(_CONFIG_DIR, name)
    return path if os.path.isfile(path) else os.path.join(_CONFIG_DIR, '.env')


def _parse_env(path):
    """KEY=value lines of a .env file (same rules as backend/src/config/env.js)"""
    out = {}
    with open(path, encoding='utf-8') as fh:
        for raw in fh:
            line = raw.strip()
            if not line or line.startswith('#'):
                continue
            m = re.match(r'^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$', line)
            if not m:
                continue
            v = m.group(2)
            if v.startswith('"'):
                end = v.rfind('"')
                v = v[1:end] if end > 0 else v[1:]
                v = re.sub(r'\\(.)', lambda x: {'n': '\n', 't': '\t', 'r': '\r'}.get(x.group(1), x.group(1)), v)
            elif v.startswith("'"):
                end = v.rfind("'")
                v = v[1:end] if end > 0 else v[1:]
            else:
                v = '' if v.startswith('#') else re.sub(r'\s+#.*$', '', v).strip()
            out[m.group(1)] = v
    return out


_ENV = None


def env(name, default=''):
    """Value of a key: environment variable, else the .env file, else default"""
    global _ENV
    if os.environ.get(name):
        return os.environ[name]
    if _ENV is None:
        path = _env_file()
        _ENV = {k: v for k, v in _parse_env(path).items() if v != ''} if os.path.isfile(path) else {}
    return _ENV.get(name) or default


# ============================== SETTINGS ==============================
# The portal's config.js (database, mail and logs folder of this server's environment are read from it)
CONFIG_JS = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'backend', 'src', 'config', 'config.js')
# The node program that reads config.js: NODE_BIN_DIR/node from the .env file, else the one in PATH
NODE = os.path.join(env('NODE_BIN_DIR'), 'node') if env('NODE_BIN_DIR') else 'node'
# node runs without LD_LIBRARY_PATH: on servers where it lists another program's libraries (e.g. Apache httpd's own
# OpenSSL), a node that uses the system OpenSSL stops with "undefined symbol: FIPS_selftest"
NODE_ENV_VARS = {k: v for k, v in os.environ.items() if k != 'LD_LIBRARY_PATH'}
# Written to cbgm_alert_request.update_by for the changes made by this script
UPDATED_BY = 'cbgm_alert_scheduler'
# Days to keep this script's own log files (cbgm-alert-scheduler-*.log); 0 = keep all
KEEP_LOG_DAYS = 30
# ======================================================================

STATUS_QUEUE = 'Queue'
STATUS_PARTIAL = 'Partial Completed'
STATUS_DONE = 'Done'

CFG = {}            # from config.js: environment, db, mail, logs_dir
LOG_LINES = []      # this run's log lines (written at the end when something happened)
VERBOSE = False


def now_text():
    return datetime.datetime.now().strftime('%Y-%m-%d %H:%M:%S')


def note(text):
    line = '%s %s' % (now_text(), text)
    LOG_LINES.append(line)
    if sys.stdout.isatty() or VERBOSE:
        print(text, flush=True)


def fail(text, code=1):
    note('ERROR: ' + text)
    flush_log(force=True)
    print('cbgm_alert_scheduler: ' + text, file=sys.stderr, flush=True)
    sys.exit(code)


def flush_log(force=False):
    """Write this run's lines to the log file (only when something happened, or with --verbose)"""
    if not LOG_LINES or not CFG.get('logs_dir'):
        return
    if not force and not VERBOSE and not any(('ERROR' in l or '->' in l) for l in LOG_LINES):
        return
    try:
        os.makedirs(CFG['logs_dir'], exist_ok=True)
        path = os.path.join(CFG['logs_dir'], 'cbgm-alert-scheduler-%s.log' % datetime.date.today().strftime('%Y%m%d'))
        with open(path, 'a', encoding='utf-8') as f:
            f.write('\n'.join(LOG_LINES) + '\n')
    except OSError as e:
        print('cbgm_alert_scheduler: cannot write the log: %s' % e, file=sys.stderr)
    LOG_LINES.clear()


def remove_old_logs():
    if KEEP_LOG_DAYS <= 0 or not CFG.get('logs_dir'):
        return
    limit = datetime.datetime.now().timestamp() - KEEP_LOG_DAYS * 86400
    try:
        for name in os.listdir(CFG['logs_dir']):
            p = os.path.join(CFG['logs_dir'], name)
            if name.startswith('cbgm-alert-scheduler-') and name.endswith('.log') and os.path.getmtime(p) < limit:
                os.remove(p)
    except OSError:
        pass


# ---------------------------------------------------------------- config.js

def load_config():
    """environment, db, mail and logs folder of this server's environment, from config.js (with Node)"""
    path = os.path.abspath(CONFIG_JS)
    if not os.path.isfile(path):
        fail('config.js not found: %s (set CONFIG_JS in SETTINGS)' % path)
    js = ("const c = require(process.argv[1]);"
          "process.stdout.write(JSON.stringify({ environment: c.environment, db: c.db || {}, mail: c.mail || {},"
          " logs_dir: (c.logs && c.logs.dir) || '' }));")
    try:
        r = subprocess.run([NODE, '-e', js, path], stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=30, env=NODE_ENV_VARS)
    except OSError as e:
        fail('cannot run node (%s) to read config.js: %s (set NODE_BIN_DIR in backend/src/config/.env.uat / .env.prod)' % (NODE, e))
    if r.returncode != 0:
        err = r.stderr.decode('utf-8', 'replace').strip().splitlines() or ['?']
        fail('config.js could not be read: %s' % next((l for l in err if 'Error' in l), err[-1]))
    c = json.loads(r.stdout.decode('utf-8'))
    CFG.update(c)
    CFG['logs_dir'] = c.get('logs_dir') or os.path.join(os.path.dirname(path), '..', '..', '..', 'logs')
    missing = [k for k in ('host', 'user', 'password', 'database') if not (c.get('db') or {}).get(k)]
    if missing:
        fail('config.js db.%s is empty' % ', db.'.join(missing))
    if not (c.get('mail') or {}).get('cbgmFrom'):
        fail('config.js mail.cbgmFrom is empty')


# ---------------------------------------------------------------- database

def db_connect():
    try:
        import mysql.connector
    except ImportError as e:
        fail('missing Python package (%s). Install with:  pip install mysql-connector-python' % e)
    d = CFG['db']
    try:
        return mysql.connector.connect(host=d['host'], port=int(d.get('port') or 3306), user=d['user'],
                                       password=d['password'], database=d['database'], charset='utf8mb4',
                                       autocommit=False, connection_timeout=15)
    except Exception as e:  # noqa: BLE001 - any connection problem stops the run
        fail('cannot connect to the database %s / %s: %s' % (d['host'], d['database'], e))


DUE_SQL = """
SELECT r.alert_request_id, r.alert_criteria_id, r.request_start_date, r.request_end_date, r.update_status,
       r.request_by, a.alertCriteriaId, a.ALERT_CRITERIA_HOSTGROUP, a.alertLevel, a.alertType, a.ALERT_CRITERIA_UID,
       a.ALERT_CRITERIA_DESC, NOW()
  FROM cbgm_alert_request r
  LEFT JOIN alert_criteria a ON a.alertCriteriaId = r.alert_criteria_id
 WHERE r.request_start_date IS NOT NULL
   AND ((LOWER(TRIM(r.update_status)) = 'queue' AND r.request_start_date <= NOW())
     OR (LOWER(TRIM(r.update_status)) = 'partial completed' AND r.request_end_date IS NOT NULL
         AND r.request_end_date <= NOW()))
 ORDER BY r.request_start_date, r.alert_request_id
"""
FIELDS = ['id', 'criteria_id', 'start', 'end', 'status', 'request_by', 'alert_id', 'app_code', 'alert_level',
          'alert_type', 'uid', 'description', 'db_now']


def due_requests(conn):
    cur = conn.cursor()
    try:
        cur.execute(DUE_SQL)
        return [dict(zip(FIELDS, row)) for row in cur.fetchall()]
    finally:
        cur.close()


def sre_leads(conn, app_code):
    if not app_code:
        return []
    cur = conn.cursor()
    try:
        cur.execute('SELECT DISTINCT sre_lead_id FROM cbgm_sre_lead_apps WHERE app_code = %s AND valid_id = 1', (app_code,))
        return [str(r[0]).strip() for r in cur.fetchall() if r[0]]
    finally:
        cur.close()


def apply_step(conn, req, snoc, from_status, to_status):
    """One transaction: alert_criteria.requiresnocupdate = snoc, and the request from_status -> to_status.
    Returns False (nothing changed) when the request no longer has from_status (changed meanwhile)."""
    cur = conn.cursor()
    try:
        cur.execute(
            'UPDATE cbgm_alert_request SET update_status = %s, update_by = %s, update_date = NOW() '
            'WHERE alert_request_id = %s AND LOWER(TRIM(update_status)) = %s',
            (to_status, UPDATED_BY, req['id'], from_status.lower()))
        if cur.rowcount != 1:
            conn.rollback()
            return False
        cur.execute('UPDATE alert_criteria SET requiresnocupdate = %s, LAST_UPDATED_DT = NOW() WHERE alertCriteriaId = %s',
                    (snoc, req['criteria_id']))
        conn.commit()
        return True
    except Exception:
        conn.rollback()
        raise
    finally:
        cur.close()


# ---------------------------------------------------------------- email

def address_of(login_id):
    """1bank ID -> <id>@<mail.domain> (as the portal's addressOf); None when it cannot be an address"""
    i = str(login_id or '').strip().lower()
    if not re.match(r'^[a-z0-9._-]+$', i):
        return None
    return '%s@%s' % (i, CFG['mail'].get('domain') or '')


def label(v):
    """Alert Level / Type for people: underscores as spaces (RESPONSE_TIME -> RESPONSE TIME, FAIL_RATE -> FAIL RATE)"""
    return str(v).replace('_', ' ').strip() if v not in (None, '') else '-'


def fmt(dt):
    return dt.strftime('%Y-%m-%d %H:%M') if isinstance(dt, datetime.datetime) else (str(dt) if dt else '-')


def build_email(req, snoc, leads):
    disabled = snoc == 0
    state = 'DISABLED' if disabled else 'ENABLED'
    status = STATUS_PARTIAL if disabled else STATUS_DONE
    rows = [
        ('App Code', req['app_code']),
        ('Alert Level', label(req['alert_level'])),
        ('Alert Type', label(req['alert_type'])),
        ('Criteria ID', req['uid']),
        ('Alert Status', 'Disabled' if disabled else 'Enabled'),
    ]
    if req['end']:
        rows += [('Alert Disable Date', fmt(req['start'])), ('Alert Enable Date', fmt(req['end']))]
    else:
        rows += [('Alert Enable Date', fmt(req['start']))]
    rows += [('Requested By', req['request_by']), ('Status', status)]
    intro = ('The alert below has been disabled.%s'
             % (' It will be enabled again on %s.' % fmt(req['end']) if req['end'] else '')) if disabled else \
        'The alert below has been enabled.'
    subject = '[CBGM] Alert %s - %s - %s - %s' % ('Disabled' if disabled else 'Enabled', req['app_code'] or '-',
                                                label(req['alert_level']), label(req['alert_type']))
    text = '%s\n\n%s\n\nThis is system generated email\n' % (intro, '\n'.join('%-20s %s' % (k + ':', v if v not in (None, '') else '-') for k, v in rows))
    # Bordered table as in the portal's Alert Enable/Disable Request email: field names (grey) left, values right
    TABLE = 'border-collapse:collapse;font-size:13px;margin:8px 0 16px'
    TH = 'text-align:left;background:#f1f3f5;border:1px solid #dee2e6;padding:6px 10px;white-space:nowrap'
    TD = 'border:1px solid #dee2e6;padding:6px 10px;word-break:break-all'
    cell = lambda v: html.escape(str(v if v not in (None, '') else '-'))
    table = '<table style="%s">%s</table>' % (TABLE, ''.join(
        '<tr><th style="%s">%s</th><td style="%s">%s</td></tr>' % (TH, html.escape(k), TD, cell(v)) for k, v in rows))
    body = ('<div style="font-family:Segoe UI,Arial,sans-serif;font-size:14px;color:#212529">'
            '<h2 style="font-size:18px;margin:0 0 12px;color:%s">Alert %s - %s</h2><p>%s</p>%s'
            '<p style="color:#6c757d;font-size:12px;margin-top:24px">This is system generated email</p></div>'
            % ('#c00000' if disabled else '#2e7d32', state.title(), html.escape(str(req['app_code'] or '')),
               html.escape(intro), table))
    to = [a for a in [address_of(req['request_by'])] + [address_of(x) for x in leads] if a]
    cc = [a for a in (CFG['mail'].get('cbgmDelegates') or []) if a]
    msg = EmailMessage()
    msg['From'] = CFG['mail']['cbgmFrom']
    msg['To'] = ', '.join(dict.fromkeys(to))
    if cc:
        msg['Cc'] = ', '.join(dict.fromkeys(cc))
    msg['Subject'] = subject
    msg['Date'] = formatdate(localtime=True)
    msg['Message-ID'] = '<%s@cbgm-alert-scheduler>' % uuid.uuid4().hex
    msg.set_content(text)
    msg.add_alternative(body, subtype='html')
    return msg


def deliver(msg):
    """PROD (mail.deliverIn): sendmail -t -i; elsewhere: saved as an .eml file in the logs folder. Returns a note."""
    m = CFG['mail']
    if CFG.get('environment') in (m.get('deliverIn') or ['PROD']):
        path = m.get('sendmailPath') or '/usr/sbin/sendmail'
        r = subprocess.run([path, '-t', '-i'], input=msg.as_bytes(), stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, timeout=60)
        if r.returncode != 0:
            raise RuntimeError('sendmail failed: %s' % r.stderr.decode('utf-8', 'replace').strip()[:300])
        recipients = [a for _, a in getaddresses([msg['To'] or '', msg['Cc'] or ''])]
        return 'sent to %s' % ', '.join(recipients)
    slug = re.sub(r'[^A-Za-z0-9]+', '_', msg['Subject'])[:60].strip('_')
    name = 'mail-%s-%s-%s.eml' % (datetime.datetime.now().strftime('%Y%m%d-%H%M%S'), slug, uuid.uuid4().hex[:6])
    os.makedirs(CFG['logs_dir'], exist_ok=True)
    with open(os.path.join(CFG['logs_dir'], name), 'wb') as f:
        f.write(msg.as_bytes())
    return 'saved as %s (%s: not sent)' % (name, CFG.get('environment'))


# ---------------------------------------------------------------- main

def steps_for(req):
    """The changes due for one request: [(requiresnocupdate, from status, to status)]"""
    st = str(req['status'] or '').strip().lower()
    now = req['db_now']
    if st == 'queue' and req['end']:
        steps = [(0, STATUS_QUEUE, STATUS_PARTIAL)]
        if req['end'] <= now:  # the end has passed too: enable it again in the same run
            steps.append((1, STATUS_PARTIAL, STATUS_DONE))
        return steps
    if st == 'queue':
        return [(1, STATUS_QUEUE, STATUS_DONE)]
    if st == 'partial completed':
        return [(1, STATUS_PARTIAL, STATUS_DONE)]
    return []


def main(argv=None):
    global VERBOSE
    p = argparse.ArgumentParser(description='Carry out due CBGM Alert Enable/Disable Requests (see the top of this file).')
    p.add_argument('--dry-run', action='store_true', help='only show what would be done; nothing is changed or sent')
    p.add_argument('--verbose', action='store_true', help='print and log every run, also when nothing is due')
    a = p.parse_args(argv)
    VERBOSE = a.verbose or a.dry_run

    load_config()
    # one run at a time (a slow run must not overlap the next cron run)
    os.makedirs(CFG['logs_dir'], exist_ok=True)
    lock = open(os.path.join(CFG['logs_dir'], '.cbgm-alert-scheduler.lock'), 'w')
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        return 0  # the previous run is still busy

    conn = db_connect()
    failed = 0
    try:
        due = due_requests(conn)
        if not due:
            note('%s: nothing due%s' % (CFG.get('environment'), ' (dry run)' if a.dry_run else ''))
        for req in due:
            if not req['alert_id']:
                note('request %s -> ERROR: alert_criteria %s not found; left as %s' % (req['id'], req['criteria_id'], req['status']))
                failed += 1
                continue
            leads = sre_leads(conn, req['app_code'])
            for snoc, from_st, to_st in steps_for(req):
                what = 'disable (requireSNOCupdate 0)' if snoc == 0 else 'enable (requireSNOCupdate 1)'
                label = 'request %s %s %s: %s -> %s' % (req['id'], req['app_code'], req['uid'], from_st, to_st)
                if a.dry_run:
                    note('%s, would %s and email %s' % (label, what, ', '.join(filter(None, [req['request_by']] + leads))))
                    continue
                try:
                    if not apply_step(conn, req, snoc, from_st, to_st):
                        note('%s: skipped (the request changed meanwhile)' % label)
                        break
                except Exception as e:  # noqa: BLE001 - one request failing must not stop the others
                    note('%s -> ERROR: %s' % (label, e))
                    failed += 1
                    break
                try:
                    note('%s, %s; email %s' % (label, what, deliver(build_email(req, snoc, leads))))
                except Exception as e:  # noqa: BLE001 - the change is saved; only the email failed
                    note('%s, %s; email ERROR: %s' % (label, what, e))
                    failed += 1
    finally:
        conn.close()
        flush_log()
        remove_old_logs()
    return 2 if failed else 0


if __name__ == '__main__':
    sys.exit(main())
