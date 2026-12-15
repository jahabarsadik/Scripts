const express = require('express');
const { query } = require('../../services/db');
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
const router = express.Router();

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

module.exports = router;
