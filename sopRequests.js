const { query } = require('../db');

/*
 * Update SOP ID approval (cbgm_sop_id_request, scripts/sql/cbgm_sop_id_request.sql):
 *   Update SOP ID page -> one row per changed alert: alert_criteria_id = alert_criteria.alertCriteriaId,
 *   old_sop_id (SOP ID when requested), new_sop_id, approval_status 'Open', sre_lead_id = the chosen
 *   cbgm_sre_lead_apps.id, requested_by = my cbgm_portal_users.id, requested_time = now.
 *   An alert with an Open request cannot be requested again until the SRE Lead decides.
 *   My Approval (that SRE Lead) -> 'Approved' (alert_criteria.SOP_ID = new_sop_id) or 'Rejected'
 *   (sre_lead_remarks required); sre_lead_approval_time = now.
 */

const STATUS = { open: 'Open', approved: 'Approved', rejected: 'Rejected' };
const SOP_MAX = 100; // cbgm_sop_id_request.old_sop_id / new_sop_id are varchar(100)
const TABLE_SCRIPT = 'scripts/sql/cbgm_sop_id_request.sql';

const fmt = (col) => `DATE_FORMAT(${col}, '%Y-%m-%d %H:%i')`;
const fullName = (p) => `COALESCE(NULLIF(TRIM(CONCAT_WS(' ', ${p}.first_name, ${p}.last_name)), ''), ${p}.\`1bank_id\`)`;

// Service Name / Alert Type / Alert Level: the matching config_service_threshold row when there is one, else alert_criteria
const ALERT_INFO_JOIN = `LEFT JOIN (SELECT criteria_id, MIN(service_name) AS service_name, MIN(alert_type) AS alert_type, MIN(alert_level) AS alert_level
                    FROM config_service_threshold WHERE valid_id = 1 GROUP BY criteria_id) t
              ON t.criteria_id = ac.ALERT_CRITERIA_UID`;
const ALERT_INFO = `COALESCE(NULLIF(t.service_name, ''), ac.ALERT_CRITERIA_DESC) AS service_name,
            COALESCE(NULLIF(t.alert_type, ''), ac.alertType) AS alert_type,
            COALESCE(NULLIF(t.alert_level, ''), ac.alertLevel) AS alert_level`;

// Every list below: the request with its alert, SOP IDs, SRE Lead and requester
const SELECT = `SELECT r.id, r.alert_criteria_id, ac.ALERT_CRITERIA_HOSTGROUP AS app_code, ac.ALERT_CRITERIA_UID AS uid, ${ALERT_INFO},
            r.old_sop_id, r.new_sop_id, r.approval_status, ${fmt('r.sre_lead_approval_time')} AS sre_time, r.sre_lead_remarks,
            s.sre_lead_id AS sre_lead, COALESCE(NULLIF(lu.USERNAME, ''), ${fullName('lp')}, s.sre_lead_id) AS sre_lead_name,
            pu.\`1bank_id\` AS request_by, ${fullName('pu')} AS requester_name, pu.email_address AS requester_email,
            ${fmt('r.requested_time')} AS requested_time
       FROM cbgm_sop_id_request r
       JOIN alert_criteria ac ON ac.alertCriteriaId = r.alert_criteria_id
       ${ALERT_INFO_JOIN}
       JOIN cbgm_sre_lead_apps s ON s.id = r.sre_lead_id
       LEFT JOIN user lu ON lu.LOGINID = s.sre_lead_id
       LEFT JOIN cbgm_portal_users lp ON lp.\`1bank_id\` = s.sre_lead_id
       LEFT JOIN cbgm_portal_users pu ON pu.id = r.requested_by`;

/** Requests waiting for me as their SRE Lead (My Approval) */
const waitingFor = (me) =>
  query(`${SELECT} WHERE LOWER(s.sre_lead_id) = LOWER(?) AND LOWER(r.approval_status) = 'open' ORDER BY r.requested_time DESC, r.id DESC`, [me]);

/** Everything I have requested, any status (My Request) */
const mine = (me) => query(`${SELECT} WHERE LOWER(pu.\`1bank_id\`) = LOWER(?) ORDER BY r.requested_time DESC, r.id DESC`, [me]);

/** alert_criteria ids (of these) that already have an Open request: Set of numbers ([] when the table is not created yet) */
async function pendingIds(alertIds) {
  if (!alertIds.length) return new Set();
  try {
    const rows = await query(`SELECT DISTINCT alert_criteria_id AS id FROM cbgm_sop_id_request WHERE alert_criteria_id IN (?) AND LOWER(approval_status) = 'open'`, [alertIds]);
    return new Set(rows.map((r) => Number(r.id)));
  } catch (err) {
    if (err.code !== 'ER_NO_SUCH_TABLE') throw err;
    console.error(`Update SOP ID: table cbgm_sop_id_request missing, run ${TABLE_SCRIPT}`);
    return new Set();
  }
}

/** Save the requests (one per changed alert) inside an open transaction. changes: [{ c: alert row, sopId }] */
async function create(conn, { changes, sreLeadAppId, requestedBy }) {
  for (const { c, sopId } of changes) {
    await conn.query(
      `INSERT INTO cbgm_sop_id_request
         (alert_criteria_id, old_sop_id, new_sop_id, approval_status, sre_lead_id, requested_by, requested_time)
       VALUES (?, ?, ?, ?, ?, ?, NOW())`,
      // old_sop_id: the SOP ID now (alert_criteria.SOP_ID may be longer than 100: kept to the column size)
      [c.id, c.sop_id ? String(c.sop_id).slice(0, SOP_MAX) : null, sopId, STATUS.open, sreLeadAppId, requestedBy]
    );
  }
}

/**
 * Record the SRE Lead's decision inside an open transaction (row = the request as listed by waitingFor).
 * Approved: alert_criteria.SOP_ID becomes new_sop_id. Returns the number of requests changed (0 = already decided).
 */
async function decide(conn, row, status, me, remarks) {
  const done = await conn.query(
    `UPDATE cbgm_sop_id_request r
       JOIN cbgm_sre_lead_apps s ON s.id = r.sre_lead_id
        SET r.approval_status = ?, r.sre_lead_remarks = ?, r.sre_lead_approval_time = NOW()
      WHERE r.id = ? AND LOWER(s.sre_lead_id) = LOWER(?) AND LOWER(r.approval_status) = 'open'`,
    [status, status === STATUS.rejected ? remarks : null, row.id, me]
  );
  if (done.affectedRows && status === STATUS.approved) {
    await conn.query('UPDATE alert_criteria SET SOP_ID = ?, LAST_UPDATED_DT = NOW() WHERE alertCriteriaId = ?', [row.new_sop_id, row.alert_criteria_id]);
    console.log(`SOP ID approved by ${me} (request ${row.id}, requested by ${row.request_by}): ${row.uid} "${row.old_sop_id || '-'}" -> "${row.new_sop_id}"`);
  }
  return done.affectedRows;
}

module.exports = { STATUS, SOP_MAX, TABLE_SCRIPT, waitingFor, mine, pendingIds, create, decide };
