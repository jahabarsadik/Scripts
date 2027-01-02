#!/usr/bin/env python3
"""
ldap_user_cleanup.py - switch off users that no longer exist in Active Directory (LDAPS).

Reads every active 1bank ID from the tables in TABLES (SETTINGS below), looks each one up in Active Directory by
sAMAccountName, and for every ID that is NOT found sets that table's flag column to its "inactive" value
(e.g. pm_users.valid_id = 0, user.IsActive = 0).

Nothing is deleted: only the flag column changes, so rows that other tables point to (foreign keys such as
pm_problem_details.create_by -> pm_users.id) stay intact.

Safety:
  * Changes the database by default (sets the flag, e.g. valid_id = 0). --dry-run only shows what would change
    and writes the report.
  * If any LDAP server cannot be searched (down, bad password, bad base DN), nothing is changed.
  * Stops when more users would be switched off than MAX_DEACTIVATE_PERCENT / MAX_DEACTIVATE_COUNT allow
    (e.g. a wrong base DN makes everyone "missing"); --force skips this check.
  * IDs in EXEMPT_IDS (local / service accounts) are never touched.
  * Each table is updated in its own transaction; only rows still active are changed.
  * Every run writes a CSV report (REPORT_DIR) of every ID checked and what was done.

Usage:
  python3 scripts/standalone/ldap_user_cleanup.py              switch off the users not found in Active Directory
  python3 scripts/standalone/ldap_user_cleanup.py --dry-run    only show what would change (nothing changed)
  python3 scripts/standalone/ldap_user_cleanup.py --force      switch them off even above the safety limit
  python3 scripts/standalone/ldap_user_cleanup.py --only pm_users   one table only (repeat --only for several)

Database and LDAP servers: read from the portal's config.js (backend/src/config/config.js), the block of this server's
environment (LOCAL / UAT / PROD, chosen by hostname as the portal does): db (host, port, user, password, database) and
ldap (REG1, REG3: host, port, secure, baseDN / searchBase, serviceDN, servicePassword, rejectUnauthorized, caFile,
timeoutMs) - the same servers and accounts the portal logs in with. Nothing to fill in here; config.js is read with
Node and no password is printed.

Needs Python 3.6+, Node (to read config.js) and:  pip install ldap3 mysql-connector-python
Exit codes: 0 done, 1 settings / connection problem (nothing changed), 2 stopped by the safety limit,
            3 an update failed (other tables may have been updated; see the report).
"""

import argparse
import csv
import datetime
import json
import os
import subprocess
import sys
import re
import socket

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


def env_list(name):
    return [x.strip() for x in env(name).split(',') if x.strip()]


# ============================== SETTINGS (values from the .env file; defaults here) ==============================

# The portal's config.js: the database and LDAP servers of this server's environment are read from it
CONFIG_JS = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'backend', 'src', 'config', 'config.js')
# The node program that reads config.js: 'node' = the one in PATH, or a full path such as '/CBGM/nodejs/bin/node'
NODE = os.path.join(env('NODE_BIN_DIR'), 'node') if env('NODE_BIN_DIR') else 'node'  # .env NODE_BIN_DIR
# node runs without LD_LIBRARY_PATH: on servers where it lists another program's libraries (e.g. Apache httpd's own
# OpenSSL), a node that uses the system OpenSSL stops with "undefined symbol: FIPS_selftest"
NODE_ENV_VARS = {k: v for k, v in os.environ.items() if k != 'LD_LIBRARY_PATH'}

# LDAP search: {ids} is replaced by (sAMAccountName=a)(sAMAccountName=b)... for a batch of IDs
LDAP_FILTER = '(&(objectCategory=person)(objectClass=user)(|{ids}))'
LDAP_BATCH = 50  # IDs per LDAP search
TREAT_DISABLED_AS_MISSING = False  # True: accounts disabled in AD count as missing

# Tables to check. One entry per table:
#   table          table name
#   id_column      column holding the 1bank ID (compared with sAMAccountName, not case-sensitive)
#   flag_column    column set to inactive_value for IDs not found in Active Directory
#   active_value   value of an active row (only these rows are checked and changed)
#   inactive_value value written for a user not found
#   join           optional: when the table holds a user id instead of the 1bank ID, a JOIN that brings the
#                  1bank ID in; the table itself is "t" (then id_column names the joined column, e.g. 'u.`1bank_id`')
#   extra_set      optional: more columns to set at the same time, e.g. "t.change_time = NOW()"
#   where          optional: extra condition on the rows to check, e.g. "t.role <> 'system'"
_DEFAULT_TABLES = [
    {'table': 'pm_users', 'id_column': '`1bank_id`', 'flag_column': 'valid_id', 'active_value': 1, 'inactive_value': 0},
    {'table': 'user', 'id_column': 'LOGINID', 'flag_column': 'ISACTIVE', 'active_value': 1, 'inactive_value': 0},
    {'table': 'cbgm_portal_users', 'id_column': '`1bank_id`', 'flag_column': 'valid_id', 'active_value': 1, 'inactive_value': 0},
]
# More tables, e.g. {"table": "ce_sre_unauthorized_change_admin", "id_column": "`1bankid`", "flag_column": "valid_id",
# "active_value": 1, "inactive_value": 0}; a table holding pm_users.id instead of the 1bank ID: add "join":
# "JOIN pm_users u ON u.id = t.user_id" and "id_column": "u.`1bank_id`"
TABLES = _DEFAULT_TABLES

# 1bank IDs never switched off (local admin / service accounts that are not in Active Directory),
# e.g. ['svc_portal', 'batch_user']
EXEMPT_IDS = env_list('LDAP_CLEANUP_EXEMPT_IDS')  # .env LDAP_CLEANUP_EXEMPT_IDS: 1bank IDs separated by commas

# Safety limit: stop (change nothing) when more than this share / number of the checked IDs would be switched off
MAX_DEACTIVATE_PERCENT = 20
MAX_DEACTIVATE_COUNT = 50

# Where the CSV report of each run is written: the portal's logs folder (this script is in scripts/standalone/)
REPORT_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'logs')

# =============================================================================================


def say(text=''):
    print(text, flush=True)


def fail(text, code=1):
    print('ldap_user_cleanup: ' + text, file=sys.stderr, flush=True)
    sys.exit(code)


# Filled from config.js by load_config(): DB = {host, port, user, password, database}; LDAP_SERVERS = [{name, url,
# start_tls, base_dn, bind_dn, password, verify, ca_file, timeout}]
ENVIRONMENT = ''
DB = {}
LDAP_SERVERS = []


def load_config():
    """Read this environment's db and ldap settings from config.js (with Node, as the portal reads it)"""
    global ENVIRONMENT, DB, LDAP_SERVERS
    path = os.path.abspath(CONFIG_JS)
    if not os.path.isfile(path):
        fail('config.js not found: %s (set CONFIG_JS in SETTINGS)' % path)
    js = ("const c = require(process.argv[1]);"
          "process.stdout.write(JSON.stringify({ environment: c.environment, db: c.db || {},"
          " ldap: (c.ldap && c.ldap.servers) || [] }));")
    try:
        r = subprocess.run([NODE, '-e', js, path], stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=30, env=NODE_ENV_VARS)
    except OSError as e:
        fail('cannot run node (%s) to read config.js: %s (set NODE_BIN_DIR in backend/src/config/.env.uat / .env.prod)' % (NODE, e))
    if r.returncode != 0:
        err = r.stderr.decode('utf-8', 'replace').strip().splitlines() or ['?']
        fail('config.js could not be read: %s' % next((l for l in err if 'Error' in l), err[-1]))
    c = json.loads(r.stdout.decode('utf-8'))
    ENVIRONMENT = c.get('environment') or '?'
    d = c.get('db') or {}
    DB = {'host': d.get('host') or '', 'port': d.get('port') or 3306, 'user': d.get('user') or '',
          'password': d.get('password') or '', 'database': d.get('database') or ''}
    LDAP_SERVERS = []
    for x in c.get('ldap') or []:
        secure = bool(x.get('secure'))
        port = x.get('port') or (636 if secure else 389)
        LDAP_SERVERS.append({
            'name': x.get('name') or '?',
            'url': '%s://%s:%s' % ('ldaps' if secure else 'ldap', x.get('host') or '', port) if x.get('host') else '',
            'start_tls': bool(x.get('startTLS')),
            'base_dn': x.get('searchBase') or x.get('baseDN') or '',
            'bind_dn': x.get('serviceDN') or '',
            'password': x.get('servicePassword') or '',
            'verify': x.get('rejectUnauthorized') is True,   # as the portal: checked only when true
            'ca_file': x.get('caFile') or '',
            'timeout': max(1, int((x.get('timeoutMs') or 10000) / 1000)),
        })


def import_libraries():
    try:
        import ldap3  # noqa: F401
        import mysql.connector  # noqa: F401
    except ImportError as err:
        fail('missing Python package (%s). Install with:  pip install ldap3 mysql-connector-python' % err)


def check_settings(tables):
    problems = []
    for k in ('host', 'user', 'database', 'password'):
        if not DB.get(k):
            problems.append('config.js db.%s is empty' % k)
    if not LDAP_SERVERS:
        problems.append('config.js has no ldap servers')
    names = {'url': 'host', 'base_dn': 'baseDN / searchBase', 'bind_dn': 'serviceDN', 'password': 'servicePassword'}
    for s in LDAP_SERVERS:
        for k, label in names.items():
            if not s.get(k):
                problems.append('config.js ldap %s: %s is empty' % (s.get('name', '?'), label))
        if s.get('url') and not s['url'].lower().startswith('ldaps://') and not s.get('start_tls'):
            problems.append('config.js ldap %s: neither secure (ldaps) nor startTLS: the password would go unencrypted' % s.get('name', '?'))
    if not tables:
        problems.append('no tables to check')
    for t in tables:
        for k in ('table', 'id_column', 'flag_column', 'active_value', 'inactive_value'):
            if k not in t or t[k] in ('', None):
                problems.append("TABLES entry %s: '%s' is missing" % (t.get('table', '?'), k))
    if '{ids}' not in LDAP_FILTER:
        problems.append('LDAP_FILTER must contain {ids}')
    if problems:
        fail('settings to fix (%s environment):\n  - %s' % (ENVIRONMENT, '\n  - '.join(problems)))


def q(name):
    """Quote a plain identifier (table name); one already quoted / qualified is left as written"""
    return name if ('`' in name or '.' in name) else '`%s`' % name


def column(t, name):
    """Column of the checked table: 't.<col>' unless already qualified (e.g. 'u.`1bank_id`')"""
    return name if '.' in name else 't.' + q(name)


# ---------------------------------------------------------------- database

def db_connect():
    import mysql.connector
    return mysql.connector.connect(host=DB['host'], port=int(DB.get('port') or 3306), user=DB['user'],
                                   password=DB['password'], database=DB['database'],
                                   charset='utf8mb4', autocommit=False, connection_timeout=15)


def active_ids(conn, t):
    """{lower-case id: original id} of the active rows of one table"""
    idc = column(t, t['id_column'])
    sql = 'SELECT DISTINCT TRIM(%s) FROM %s t %s WHERE %s = %%s AND %s IS NOT NULL AND TRIM(%s) <> \'\'%s' % (
        idc, q(t['table']), t.get('join', ''), column(t, t['flag_column']), idc, idc,
        (' AND (%s)' % t['where']) if t.get('where') else '')
    cur = conn.cursor()
    try:
        cur.execute(sql, (t['active_value'],))
        return {str(r[0]).strip().lower(): str(r[0]).strip() for r in cur.fetchall()}
    finally:
        cur.close()


def deactivate(conn, t, ids):
    """Set the flag to inactive for these IDs (still-active rows only), in one transaction; returns rows changed"""
    if not ids:
        return 0
    idc = column(t, t['id_column'])
    flag = column(t, t['flag_column'])
    extra = (', ' + t['extra_set']) if t.get('extra_set') else ''
    changed = 0
    ids = sorted(ids)
    cur = conn.cursor()
    try:
        for i in range(0, len(ids), 500):
            chunk = ids[i:i + 500]
            sql = 'UPDATE %s t %s SET %s = %%s%s WHERE %s = %%s AND LOWER(TRIM(%s)) IN (%s)%s' % (
                q(t['table']), t.get('join', ''), flag, extra, flag, idc, ', '.join(['%s'] * len(chunk)),
                (' AND (%s)' % t['where']) if t.get('where') else '')
            cur.execute(sql, [t['inactive_value'], t['active_value']] + chunk)
            changed += max(cur.rowcount, 0)   # mysql-connector: execute() returns None; rows changed are in rowcount
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        cur.close()
    return changed


# ---------------------------------------------------------------- LDAP

def ldap_escape(value):
    """RFC 4515 filter escaping"""
    out = []
    for ch in value:
        if ch in '\\*()\0':
            out.append('\\%02x' % ord(ch))
        else:
            out.append(ch)
    return ''.join(out)


def ldap_lookup(ids):
    """{lower-case id: 'found' | 'disabled'} for the IDs found on any server. Raises when a server cannot be searched."""
    import ldap3
    import ssl
    found = {}
    for s in LDAP_SERVERS:
        # certificate checked only when config.js says rejectUnauthorized: true (with caFile), as the portal does
        tls = ldap3.Tls(validate=ssl.CERT_REQUIRED, ca_certs_file=s['ca_file'] or None) if s.get('verify') else ldap3.Tls(validate=ssl.CERT_NONE)
        server = ldap3.Server(s['url'], use_ssl=s['url'].lower().startswith('ldaps://'), tls=tls, get_info=ldap3.NONE,
                              connect_timeout=s.get('timeout', 15))
        conn = ldap3.Connection(server, user=s['bind_dn'], password=s['password'],
                                auto_bind=ldap3.AUTO_BIND_TLS_BEFORE_BIND if s.get('start_tls') else True,
                                receive_timeout=s.get('timeout', 15), read_only=True)
        try:
            batch = sorted(ids)
            for i in range(0, len(batch), LDAP_BATCH):
                chunk = batch[i:i + LDAP_BATCH]
                flt = LDAP_FILTER.replace('{ids}', ''.join('(sAMAccountName=%s)' % ldap_escape(x) for x in chunk))
                ok = conn.search(s['base_dn'], flt, search_scope=ldap3.SUBTREE,
                                 attributes=['sAMAccountName', 'userAccountControl'], size_limit=0)
                if not ok and conn.result.get('result') not in (0, 4):  # 0 success, 4 size limit (not expected)
                    raise RuntimeError('LDAP search failed on %s: %s' % (s['name'], conn.result.get('description')))
                for e in conn.entries:
                    attrs = {k.lower(): v for k, v in e.entry_attributes_as_dict.items()}
                    sam = str((attrs.get('samaccountname') or [''])[0] or '').strip().lower()
                    if not sam:
                        continue
                    uac = (attrs.get('useraccountcontrol') or [0])[0]
                    disabled = bool(int(uac or 0) & 2)
                    # found on any server wins over disabled
                    if found.get(sam) != 'found':
                        found[sam] = 'disabled' if disabled else 'found'
        finally:
            conn.unbind()
        say('  %s: searched %d IDs' % (s['name'], len(ids)))
    return found


# ---------------------------------------------------------------- main

def main(argv=None):
    p = argparse.ArgumentParser(description='Switch off users that are not in Active Directory (see the top of this file).')
    p.add_argument('--dry-run', action='store_true', help='only show what would change; the database is not changed')
    p.add_argument('--apply', action='store_true', help=argparse.SUPPRESS)  # old option: applying is now the default
    p.add_argument('--force', action='store_true', help='skip the safety limit (MAX_DEACTIVATE_PERCENT / COUNT)')
    p.add_argument('--only', action='append', metavar='TABLE', help='check only this table (repeat for several)')
    args = p.parse_args(argv)
    args.apply = not args.dry_run  # default: change the database

    tables = [t for t in TABLES if not args.only or t.get('table') in args.only]
    if args.only:
        unknown = set(args.only) - {t.get('table') for t in TABLES}
        if unknown:
            fail('not in TABLES: %s' % ', '.join(sorted(unknown)))
    load_config()
    check_settings(tables)
    import_libraries()

    mode = 'APPLY' if args.apply else 'DRY RUN (nothing is changed; run without --dry-run to apply)'
    say('ldap_user_cleanup  %s  %s  (%s: db %s / %s, ldap %s)' % (
        datetime.datetime.now().strftime('%Y-%m-%d %H:%M:%S'), mode, ENVIRONMENT, DB['host'], DB['database'],
        ', '.join('%s %s' % (x['name'], x['url']) for x in LDAP_SERVERS)))

    # 1. active IDs per table
    try:
        conn = db_connect()
    except Exception as err:
        fail('cannot connect to the database: %s' % err)
    per_table = {}
    try:
        for t in tables:
            per_table[t['table']] = active_ids(conn, t)
            say('  %-30s %d active ID(s)' % (t['table'], len(per_table[t['table']])))
    except Exception as err:
        conn.close()
        fail('cannot read the tables: %s' % err)

    exempt = {x.strip().lower() for x in EXEMPT_IDS if x and x.strip()}
    all_ids = set()
    for ids in per_table.values():
        all_ids.update(ids)
    to_check = all_ids - exempt
    say('  %d distinct ID(s) to check in Active Directory (%d exempt)' % (len(to_check), len(all_ids & exempt)))

    # 2. Active Directory (any failure: stop, nothing changed)
    try:
        found = ldap_lookup(to_check) if to_check else {}
    except Exception as err:
        conn.close()
        fail('Active Directory check failed, nothing changed: %s' % err)

    missing = {x for x in to_check if found.get(x) is None or (TREAT_DISABLED_AS_MISSING and found.get(x) == 'disabled')}
    say('  %d found, %d not found%s' % (len(to_check) - len(missing), len(missing),
                                          ' (disabled counted as not found)' if TREAT_DISABLED_AS_MISSING else ''))

    # 3. safety limit
    limit_hit = to_check and (len(missing) * 100.0 / len(to_check) > MAX_DEACTIVATE_PERCENT or len(missing) > MAX_DEACTIVATE_COUNT)
    stopped = bool(limit_hit and not args.force)

    # 4. update (default; not with --dry-run; only within the limit)
    results = {}
    failed = []
    if args.apply and not stopped:
        for t in tables:
            ids = [x for x in per_table[t['table']] if x in missing]
            try:
                results[t['table']] = deactivate(conn, t, ids)
            except Exception as err:
                failed.append(t['table'])
                say('  FAILED on %s (rolled back for this table): %s' % (t['table'], err))
    conn.close()

    # 5. report
    os.makedirs(REPORT_DIR, exist_ok=True)
    stamp = datetime.datetime.now().strftime('%Y%m%d_%H%M%S')
    report = os.path.abspath(os.path.join(REPORT_DIR, 'ldap_user_cleanup_%s%s.csv' % (stamp, '' if args.apply else '_dryrun')))
    with open(report, 'w', newline='') as fh:
        w = csv.writer(fh)
        w.writerow(['1bank ID', 'Active Directory', 'Table', 'Action'])
        for t in tables:
            for low, original in sorted(per_table[t['table']].items()):
                if low in exempt:
                    ad, action = 'not checked', 'exempt'
                elif low in missing:
                    ad = 'disabled' if found.get(low) == 'disabled' else 'not found'
                    if t['table'] in failed:
                        action = 'FAILED'
                    elif args.apply and not stopped:
                        action = '%s set to %s' % (t['flag_column'], t['inactive_value'])
                    else:
                        action = 'would set %s to %s' % (t['flag_column'], t['inactive_value'])
                else:
                    ad, action = found.get(low, 'found'), 'kept'
                w.writerow([original, ad, t['table'], action])

    say('')
    for t in tables:
        n = len([x for x in per_table[t['table']] if x in missing])
        if args.apply and not stopped:
            say('  %-30s %d row(s) switched off (%s = %s)' % (t['table'], results.get(t['table'], 0), t['flag_column'], t['inactive_value']))
        else:
            say('  %-30s %d ID(s) would be switched off' % (t['table'], n))
    if missing:
        say('  Not found: ' + ', '.join(sorted(missing)[:30]) + (' ...' if len(missing) > 30 else ''))
    say('  Report: ' + report)

    if stopped:
        fail('stopped by the safety limit: %d of %d IDs (%.0f%%) would be switched off (limit %s%% / %s). '
             'Check the report and the LDAP settings; use --force if this is expected. Nothing changed.'
             % (len(missing), len(to_check), len(missing) * 100.0 / len(to_check), MAX_DEACTIVATE_PERCENT, MAX_DEACTIVATE_COUNT), 2)
    if failed:
        sys.exit(3)
    if not args.apply:
        say('Dry run: nothing was changed. Run again without --dry-run to switch them off.')
    return 0


if __name__ == '__main__':
    sys.exit(main())
