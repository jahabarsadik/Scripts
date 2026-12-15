const express = require('express');
const { query } = require('../../services/db');
const cbgmMail = require('../../services/cbgm/cbgmMail');
const tier2Requests = require('../../services/cbgm/tier2Requests');
const blackoutRequests = require('../../services/cbgm/blackoutRequests');
const sopRequests = require('../../services/cbgm/sopRequests');
const { orEmptyWhenNoTable } = require('../../services/cbgm/sreLeadApps');

// CBGM My Request: everything the logged-in user (1bank ID = req.user.username) has requested, any status
//   Alert Onboarding     : alert_onboard_request.requested_by -> cbgm_portal_users.id whose `1bank_id` = me
//   Alert Enable/Disable : cbgm_alert_request.request_by = me
//   Update Threshold     : config_service_threshold_history.request_by = me
//   Tier-2 Journey       : c2e_mtj_journey_app_request.requester_by = me (services/cbgm/tier2Requests.js)
//   Application Blackout : cbgm_app_blackout_request.requested_by -> cbgm_portal_users.id whose `1bank_id` = me
//   Update SOP ID        : cbgm_sop_id_request.requested_by, the same way
//
// Cancel (POST /cancel): the requester can cancel their own request while it is still Open (not approved or
// rejected); the status becomes 'Cancelled', so it leaves My Approval. Email: To the requester, Cc the SRE Lead +
// mail.cbgmDelegates (Tier-2 Journey: Cc the approver (Checker) only). Alert Enable/Disable requests in Queue are
// cancelled through POST /api/cbgm/alert-requests/:id/cancel instead (as on the Request Status page).
const router = express.Router();
const CANCELLED = 'Cancelled';

const fmt = (col) => `DATE_FORMAT(${col}, '%Y-%m-%d %H:%i')`;
// "Name (1bank ID)" for a 1bank ID column, using the user table when the person is known
const personName = (alias, idCol) => `COALESCE(NULLIF(${alias}.USERNAME, ''), ${idCol})`;

function onboarding(me) {
  return query(
    `SELECT r.id, COALESCE(s.app_code, di.app_code) AS app_code, di.index_name, sm.service_name,
            r.alert_type, r.alert_level, r.consecutive_points, r.operator, r.threshold, r.snoc_flag, r.remarks,
            COALESCE(NULLIF(r.sre_lead_approval_status, ''), 'Open') AS sre_status, ${fmt('r.sre_lead_approval_time')} AS sre_time,
            s.sre_lead_id AS sre_lead, ${personName('lu', 's.sre_lead_id')} AS sre_lead_name, r.sre_lead_remarks,
            r.cbgm_approval_status AS cbgm_status, ${fmt('r.cbgm_approval_time')} AS cbgm_time, r.cbgm_approver_remarks,
            ap.\`1bank_id\` AS cbgm_approver,
            COALESCE(NULLIF(TRIM(CONCAT_WS(' ', ap.first_name, ap.last_name)), ''), ap.\`1bank_id\`) AS cbgm_approver_name,
            ${fmt('r.requested_time')} AS requested_time
       FROM alert_onboard_request r
       JOIN cbgm_portal_users me ON me.id = r.requested_by
       LEFT JOIN cbgm_sre_lead_apps s ON s.id = r.sre_lead_id
       LEFT JOIN user lu ON lu.LOGINID = s.sre_lead_id
       LEFT JOIN cbgm_portal_users ap ON ap.id = r.cbgm_approval_id -- CBGM approver
       LEFT JOIN cbgm_daily_service_monitoring sm ON sm.id = r.service_id
       LEFT JOIN cbgm_daily_index di ON di.id = sm.index_id
      WHERE LOWER(me.\`1bank_id\`) = LOWER(?)
      ORDER BY r.requested_time DESC, r.id DESC`,
    [me]
  );
}

function alertRequests(me) {
  return query(
    `SELECT r.alert_request_id AS id, ac.ALERT_CRITERIA_HOSTGROUP AS app_code, ac.alertLevel AS alert_level, ac.alertType AS alert_type,
            ac.ALERT_CRITERIA_UID AS criteria_uid, r.require_snoc_flag + 0 AS snoc_flag, r.update_status AS status,
            ${fmt('r.request_start_date')} AS start_date, ${fmt('r.request_end_date')} AS end_date,
            r.approved_status, r.approved_by, ${fmt('r.approved_time')} AS approved_time,
            ${fmt('r.request_date')} AS requested_time
       FROM cbgm_alert_request r
       LEFT JOIN alert_criteria ac ON ac.alertCriteriaId = r.alert_criteria_id
      WHERE LOWER(r.request_by) = LOWER(?)
      ORDER BY r.request_date DESC, r.alert_request_id DESC`,
    [me]
  ).then((rows) =>
    // require_snoc_flag 0 = disable request (start = Disable Date, end = Enable Date); 1 = enable request (start = Enable Date)
    rows.map((r) => ({ ...r, action: Number(r.snoc_flag) === 0 ? 'disable' : 'enable' }))
  );
}

function thresholdRequests(me) {
  return query(
    `SELECT h.id, h.app_code, h.service_name, h.peak_hours, t.alert_type, t.alert_level,
            h.old_low_conservative_points AS old_low, h.new_low_conservative_points AS new_low,
            h.old_failure_percent AS old_failure, h.new_failure_percent AS new_failure,
            h.old_high_conservative_point AS old_high, h.new_high_conservative_point AS new_high,
            h.approval_status, h.approved_by, ${personName('au', 'h.approved_by')} AS approver_name, h.approver_remarks,
            ${fmt('h.approved_time')} AS approved_time, ${fmt('h.change_time')} AS requested_time
       FROM config_service_threshold_history h
       LEFT JOIN config_service_threshold t ON t.id = h.threshold_id
       LEFT JOIN user au ON au.LOGINID = h.approved_by
      WHERE LOWER(h.request_by) = LOWER(?)
      ORDER BY h.change_time DESC, h.id DESC`,
    [me]
  );
}

/** Tier-2 Journey requests; [] with a note when the request table is not ready (app_code column missing) */
const tier2 = (me) => tier2Requests.mine(me).catch((err) => {
  const problem = tier2Requests.setupProblem(err);
  if (!problem) throw err;
  console.error(`My Request (Tier-2 Journey): ${problem}`);
  return [];
});

/** Application Blackout requests; [] when the table is not there yet (scripts/sql/cbgm_app_blackout_request.sql) */
const blackout = (me) => blackoutRequests.mine(me).catch((err) => {
  if (err.code !== 'ER_NO_SUCH_TABLE') throw err;
  console.error('My Request (Application Blackout): table cbgm_app_blackout_request is missing (scripts/sql/cbgm_app_blackout_request.sql)');
  return [];
});

/** Update SOP ID requests; [] when the table is not created yet */
const sop = (me) => orEmptyWhenNoTable(sopRequests.mine(me), 'My Request (Update SOP ID)', sopRequests.TABLE_SCRIPT);

// GET /api/cbgm/my-requests -> { onboarding, alertRequests, threshold, tier2, blackout, sop } (lists)
router.get('/', async (req, res, next) => {
  try {
    const me = req.user.username;
    const [a, b, c, d, e, f] = await Promise.all([onboarding(me), alertRequests(me), thresholdRequests(me), tier2(me), blackout(me), sop(me)]);
    res.json({ onboarding: a, alertRequests: b, threshold: c, tier2: d, blackout: e, sop: f });
  } catch (err) {
    next(err);
  }
});

const isOpen = (v) => !v || String(v).trim() === '' || String(v).trim().toLowerCase() === 'open';
const is = (v, s) => String(v || '').trim().toLowerCase() === s;

/*
 * One entry per request type: list (my requests), canCancel(row), cancel(row, me) -> affected rows (0 = no longer Open),
 * and what the email says. Each UPDATE checks the status again, so a request decided in the meantime is not cancelled.
 */
const CANCEL = {
  onboarding: {
    label: 'Alert Onboarding',
    list: onboarding,
    // Open until the CBGM Team decides: waiting for the SRE Lead, or approved by them and waiting for the CBGM Team
    stage: (r) => (isOpen(r.sre_status) ? 'sre' : is(r.sre_status, 'approved') && isOpen(r.cbgm_status) ? 'cbgm' : null),
    canCancel: (r) => !!CANCEL.onboarding.stage(r),
    cancel: async (r) => (CANCEL.onboarding.stage(r) === 'sre'
      ? query(`UPDATE alert_onboard_request SET sre_lead_approval_status = ?
                WHERE id = ? AND (sre_lead_approval_status IS NULL OR sre_lead_approval_status = '' OR LOWER(sre_lead_approval_status) = 'open')`, [CANCELLED, r.id])
      : query(`UPDATE alert_onboard_request SET cbgm_approval_status = ?
                WHERE id = ? AND LOWER(sre_lead_approval_status) = 'approved'
                  AND (cbgm_approval_status IS NULL OR cbgm_approval_status = '' OR LOWER(cbgm_approval_status) = 'open')`, [CANCELLED, r.id])),
    leads: (r) => [r.sre_lead],
    details: (r) => [['App Code', r.app_code], ['Index', r.index_name], ['Service Name', r.service_name], ['Alert Type', r.alert_type], ['Alert Level', r.alert_level],
      ['Waiting for', CANCEL.onboarding.stage(r) === 'cbgm' ? 'CBGM Team (approved by the SRE Lead)' : 'SRE Lead'], ['SRE Lead', r.sre_lead], ['Requested On', r.requested_time]],
  },
  threshold: {
    label: 'Update Threshold',
    list: thresholdRequests,
    canCancel: (r) => is(r.approval_status, 'open'),
    cancel: (r, me) => query(`UPDATE config_service_threshold_history SET approval_status = ?
                               WHERE id = ? AND LOWER(request_by) = LOWER(?) AND LOWER(approval_status) = 'open'`, [CANCELLED, r.id, me]),
    leads: (r) => [r.approved_by],
    details: (r) => [['App Code', r.app_code], ['Service Name', r.service_name], ['Hours Type', r.peak_hours], ['Alert Type', r.alert_type], ['Alert Level', r.alert_level],
      ['Consecutive Point', `${r.old_low ?? '—'} → ${r.new_low ?? '—'}`], ['Fail Rate %', `${r.old_failure ?? '—'} → ${r.new_failure ?? '—'}`],
      ['Threshold Value', `${r.old_high ?? '—'} → ${r.new_high ?? '—'}`], ['SRE Lead', r.approved_by], ['Requested On', r.requested_time]],
  },
  blackout: {
    label: 'Application Blackout',
    list: blackout,
    canCancel: (r) => is(r.approval_status, 'open'),
    cancel: (r) => query("UPDATE cbgm_app_blackout_request SET approval_status = ? WHERE id = ? AND LOWER(approval_status) = 'open'", [CANCELLED, r.id]),
    leads: (r) => [r.sre_lead],
    details: (r) => [['App Code', r.app_code], ['Blackout Start (SGT)', r.start_date], ['Blackout End (SGT)', r.end_date], ['Reason', r.reason],
      ['SRE Lead', r.sre_lead], ['Requested On', r.requested_time]],
  },
  sop: {
    label: 'Update SOP ID',
    list: sop,
    canCancel: (r) => is(r.approval_status, 'open'),
    cancel: (r) => query("UPDATE cbgm_sop_id_request SET approval_status = ? WHERE id = ? AND LOWER(approval_status) = 'open'", [CANCELLED, r.id]),
    leads: (r) => [r.sre_lead],
    details: (r) => [['App Code', r.app_code], ['Service Name', r.service_name], ['Alert Type', r.alert_type], ['Alert Level', r.alert_level], ['Criteria ID', r.uid],
      ['SOP ID', `${r.old_sop_id || '—'} → ${r.new_sop_id}`], ['SRE Lead', r.sre_lead], ['Requested On', r.requested_time]],
  },
  tier2: {
    label: 'Tier-2 Journey',
    list: tier2,
    canCancel: (r) => is(r.approver_status, 'open'),
    cancel: (r, me) => query(`UPDATE c2e_mtj_journey_app_request SET approver_status = ?
                               WHERE id = ? AND LOWER(requester_by) = LOWER(?) AND LOWER(approver_status) = 'open'`, [CANCELLED, r.id, me]),
    leads: (r) => [r.approver_1bank_id], // the Checker (approver); no mail.cbgmDelegates for Tier-2 Journey
    noDelegates: true,
    details: (r) => [['Request Type', r.request_type || 'Add'], ['App Code', r.app_code], ['MTJ Journey', r.mtj_journey], ['Health Check ID', r.health_id],
      ['Service Name', r.service_name], ['Alert Type', r.monitoring_type], ['Approver', r.approver_1bank_id], ['Requested On', r.requested_time]],
  },
};

// POST /api/cbgm/my-requests/cancel  { type: 'onboarding' | 'threshold' | 'blackout' | 'sop' | 'tier2', id }
//   Only my own request, only while it is Open -> status 'Cancelled', email (see the top of this file)
router.post('/cancel', async (req, res, next) => {
  try {
    const me = req.user.username;
    const type = String((req.body && req.body.type) || '');
    const id = Number(req.body && req.body.id);
    const t = CANCEL[type];
    if (!t || !Number.isInteger(id)) return res.status(422).json({ message: 'Unknown request' });
    const row = (await t.list(me)).find((r) => Number(r.id) === id); // my own requests only
    if (!row) return res.status(404).json({ message: 'Request not found' });
    if (!t.canCancel(row)) return res.status(409).json({ message: 'This request is no longer open (already approved, rejected or cancelled). Refresh the list.' });
    const done = await t.cancel(row, me);
    if (!done.affectedRows) return res.status(409).json({ message: 'This request was decided a moment ago and can no longer be cancelled. Refresh the list.' });
    console.log(`${t.label} request ${id} cancelled by ${me}`);
    cbgmMail.requestCancelled({ label: t.label, details: t.details(row), leads: t.leads(row).filter(Boolean), noDelegates: !!t.noDelegates, user: req.user });
    res.json({ message: 'Request cancelled' });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
