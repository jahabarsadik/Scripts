const express = require('express');
const { query, getConnection } = require('../../services/db');
const { canUseApp, appCodesFor, NO_ACCESS } = require('../../services/cbgm/appAccess');
const cbgmMail = require('../../services/cbgm/cbgmMail');
const sopRequests = require('../../services/cbgm/sopRequests');
const sreLeadApps = require('../../services/cbgm/sreLeadApps');

// CBGM Update SOP ID
//   App Codes: alert_criteria.ALERT_CRITERIA_HOSTGROUP (only the user's own App Codes: user.APPLICATION)
//   Rows: the App Code's alert_criteria; Service Name / Alert Type / Alert Level come from the matching
//   config_service_threshold row (criteria_id = ALERT_CRITERIA_UID) when there is one, else from alert_criteria.
//   Submit saves one request per changed alert in cbgm_sop_id_request for the chosen SRE Lead (cbgm_sre_lead_apps)
//   and emails them; alert_criteria.SOP_ID changes only when they approve on My Approval (services/cbgm/sopRequests.js).
//   An alert with a request still Open (`pending`) cannot be changed again until it is decided.
const router = express.Router();

const SOP_MAX = sopRequests.SOP_MAX; // cbgm_sop_id_request.new_sop_id is VARCHAR(100) (alert_criteria.SOP_ID is 255)
// Allowed SOP IDs: <APPCODE>_ then A_, T_ or HC_ + digits, or B_ + text without "_"
// (e.g. P2P-SG_A_123, P2P-SG_HC_45, P2P-SG_B_Payment); same rule in SopForm.jsx
const escapeRegex = (v) => String(v).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const sopPattern = (appCode) => new RegExp(`^${escapeRegex(appCode)}_((A|T|HC)_[0-9]+|B_[^_]+)$`);
const sopHint = (appCode) => `${appCode}_A_<digits>, ${appCode}_T_<digits>, ${appCode}_HC_<digits> or ${appCode}_B_<text> (e.g. ${appCode}_A_123)`;
const str = (v) => (v === undefined || v === null ? '' : String(v).trim());

async function criteriaFor(appCode) {
  const rows = await query(
    `SELECT ac.alertCriteriaId AS id, ac.ALERT_CRITERIA_UID AS uid, ac.SOP_ID AS sop_id,
            COALESCE(NULLIF(t.service_name, ''), ac.ALERT_CRITERIA_DESC) AS service_name,
            COALESCE(NULLIF(t.alert_type, ''), ac.alertType) AS alert_type,
            COALESCE(NULLIF(t.alert_level, ''), ac.alertLevel) AS alert_level
       FROM alert_criteria ac
       LEFT JOIN (SELECT criteria_id, MIN(service_name) AS service_name, MIN(alert_type) AS alert_type, MIN(alert_level) AS alert_level
                    FROM config_service_threshold WHERE valid_id = 1 GROUP BY criteria_id) t
              ON t.criteria_id = ac.ALERT_CRITERIA_UID
      WHERE ac.ALERT_CRITERIA_HOSTGROUP = ?
      ORDER BY service_name, alert_type, alert_level, ac.ALERT_CRITERIA_UID`,
    [appCode]
  );
  const pending = await sopRequests.pendingIds(rows.map((r) => r.id));
  return rows.map((r) => ({ ...r, pending: pending.has(Number(r.id)) }));
}

// GET /api/cbgm/sop/app-codes -> ['APP1', ...] (administrators: config_service_threshold; others: user.APPLICATION)
router.get('/app-codes', async (req, res, next) => {
  try {
    res.json(await appCodesFor(req.user));
  } catch (err) {
    next(err);
  }
});

// GET /api/cbgm/sop/sre-leads?appCode= -> [{ value: cbgm_sre_lead_apps.id, label: "Name (1bank ID)" }] (not the requester)
router.get('/sre-leads', async (req, res, next) => {
  try {
    const appCode = str(req.query.appCode);
    if (!appCode || !canUseApp(req.user, appCode)) return res.json([]);
    res.json((await sreLeadApps.sreLeadOptions(appCode, req.user.username)).map(({ value, label }) => ({ value, label })));
  } catch (err) {
    next(err);
  }
});

// GET /api/cbgm/sop/criteria?appCode= -> [{ id, uid, service_name, alert_type, alert_level, sop_id, pending }]
router.get('/criteria', async (req, res, next) => {
  try {
    const appCode = str(req.query.appCode);
    if (!canUseApp(req.user, appCode)) return res.json([]);
    res.json(await criteriaFor(appCode));
  } catch (err) {
    next(err);
  }
});

// POST /api/cbgm/sop  { appCode, sreLeadId, changes: [{ uid, sopId }] }
//   -> one cbgm_sop_id_request row per changed alert (Open, one transaction), then email the SRE Lead (Cc mail.cbgmDelegates)
router.post('/', async (req, res, next) => {
  try {
    const b = req.body || {};
    const appCode = str(b.appCode);
    if (!appCode) return res.status(422).json({ message: 'Select an App Code', errors: { appCode: 'Select an App Code' } });
    if (!canUseApp(req.user, appCode)) return res.status(403).json({ message: NO_ACCESS, errors: { appCode: NO_ACCESS } });
    if (!Array.isArray(b.changes) || !b.changes.length) {
      return res.status(422).json({ message: 'Turn on and change at least one SOP ID', errors: { changes: 'Nothing to update' } });
    }
    const sreLeadId = str(b.sreLeadId);
    if (!sreLeadId) return res.status(422).json({ message: 'Select the SRE Lead', errors: { sreLeadId: 'Select the SRE Lead' } });
    const { lead, error } = await sreLeadApps.chosenLead(appCode, sreLeadId, req.user.username);
    if (error) return res.status(422).json({ message: error, errors: { sreLeadId: error } });
    const requestedBy = await sreLeadApps.portalId(req.user.username);
    if (!requestedBy) return res.status(403).json({ message: sreLeadApps.NOT_PORTAL_USER });

    const current = new Map((await criteriaFor(appCode)).map((c) => [c.uid, c]));
    const rowErrors = {};
    const changes = [];
    const seen = new Set();
    for (const ch of b.changes) {
      const c = current.get(str(ch && ch.uid));
      if (!c) return res.status(422).json({ message: 'A Criteria ID does not belong to this App Code' });
      if (seen.has(c.uid)) continue;
      seen.add(c.uid);
      const sopId = str(ch.sopId);
      if (c.pending) rowErrors[c.uid] = 'A change for this alert is already waiting for approval';
      else if (!sopId) rowErrors[c.uid] = 'SOP ID is required';
      else if (sopId.length > SOP_MAX) rowErrors[c.uid] = `SOP ID can be at most ${SOP_MAX} characters`;
      else if (/[\x00-\x1f\x7f]/.test(sopId)) rowErrors[c.uid] = 'SOP ID contains invalid characters';
      else if (!sopPattern(appCode).test(sopId)) rowErrors[c.uid] = `SOP ID must be ${sopHint(appCode)}`;
      else if (sopId !== str(c.sop_id)) changes.push({ c, sopId });
    }
    if (Object.keys(rowErrors).length) return res.status(422).json({ message: 'Please correct the highlighted SOP IDs', errors: { rows: rowErrors } });
    if (!changes.length) return res.status(422).json({ message: 'No SOP IDs were changed', errors: { changes: 'No SOP IDs were changed' } });

    const conn = await getConnection();
    try {
      await conn.beginTransaction();
      await sopRequests.create(conn, { changes, sreLeadAppId: Number(lead.value), requestedBy });
      await conn.commit();
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
    // Email: the chosen SRE Lead (link to My Approval), Cc mail.cbgmDelegates
    cbgmMail.sopRequested({ appCode, changes, lead, user: req.user });
    res.status(201).json({ count: changes.length, sreLead: lead.label });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
