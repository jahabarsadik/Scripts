const { query } = require('../db');
const { sreLeadOptions, portalId } = require('./sreLeadApps');

/*
 * Application Blackout approval (cbgm_app_blackout_request, scripts/sql/cbgm_app_blackout_request.sql):
 *   Application Blackout page -> one row, approval_status 'Open', sre_lead_id = the chosen cbgm_sre_lead_apps.id,
 *   requested_by = my cbgm_portal_users.id, requested_time = now. Times are SGT, as in maintenance_window.
 *   My Approval (that SRE Lead) -> 'Approved' (the window is added to maintenance_window, so it shows under the
 *   requester's Maintenance Window) or 'Rejected' (sre_lead_remarks required); sre_lead_approval_time = now.
 */

const STATUS = { open: 'Open', approved: 'Approved', rejected: 'Rejected' };
const SYSTEM_RECORD_INFO = 'UPDATE BY SYSTEM'; // maintenance_window.INCIDENT_OR_CHANGE_RECORD_INFO, as the page always saved it
const MAX_REMARKS = 500; // sre_lead_remarks is varchar(500)

const fmt = (col) => `DATE_FORMAT(${col}, '%Y-%m-%d %H:%i')`;
const fullName = (p) => `COALESCE(NULLIF(TRIM(CONCAT_WS(' ', ${p}.first_name, ${p}.last_name)), ''), ${p}.\`1bank_id\`)`;
const leadName = `COALESCE(NULLIF(lu.USERNAME, ''), ${fullName('lp')}, s.sre_lead_id)`;

// Every list below: the request with App Code, window, reason, SRE Lead and requester
const SELECT = `SELECT r.id, r.app_code, ${fmt('r.blackout_start_time')} AS start_date, ${fmt('r.blackout_end_time')} AS end_date,
            r.blackout_reason AS reason, r.approval_status, ${fmt('r.sre_lead_approval_time')} AS sre_time, r.sre_lead_remarks,
            s.sre_lead_id AS sre_lead, ${leadName} AS sre_lead_name,
            pu.\`1bank_id\` AS request_by, ${fullName('pu')} AS requester_name, pu.email_address AS requester_email,
            ${fmt('r.requested_time')} AS requested_time
       FROM cbgm_app_blackout_request r
       JOIN cbgm_sre_lead_apps s ON s.id = r.sre_lead_id
       LEFT JOIN user lu ON lu.LOGINID = s.sre_lead_id
       LEFT JOIN cbgm_portal_users lp ON lp.\`1bank_id\` = s.sre_lead_id
       LEFT JOIN cbgm_portal_users pu ON pu.id = r.requested_by`;

/** Requests waiting for me as their SRE Lead (My Approval) */
const waitingFor = (me) =>
  query(`${SELECT} WHERE LOWER(s.sre_lead_id) = LOWER(?) AND LOWER(r.approval_status) = 'open' ORDER BY r.requested_time DESC, r.id DESC`, [me]);

/** Everything I have requested, any status (My Request) */
const mine = (me) =>
  query(`${SELECT} WHERE LOWER(pu.\`1bank_id\`) = LOWER(?) ORDER BY r.requested_time DESC, r.id DESC`, [me]);

/** Save a new request (approval_status Open). start / end: "YYYY-MM-DD HH:mm:00" (SGT). Returns the new id. */
async function create({ appCode, start, end, reason, sreLeadAppId, requestedBy }) {
  const result = await query(
    `INSERT INTO cbgm_app_blackout_request
       (app_code, blackout_start_time, blackout_end_time, blackout_reason, approval_status, sre_lead_id, requested_by, requested_time)
     VALUES (?, ?, ?, ?, ?, ?, ?, NOW())`,
    [appCode, start, end, reason, STATUS.open, sreLeadAppId, requestedBy]
  );
  return result.insertId;
}

/**
 * Record the SRE Lead's decision inside an open transaction (row = the request as listed by waitingFor).
 * Approved: the window is added to maintenance_window for the requester (CREATER_NAME = their 1bank ID, so it shows
 * on their Maintenance Window page). Returns the number of requests changed (0 = already decided).
 */
async function decide(conn, row, status, me, remarks) {
  const done = await conn.query(
    `UPDATE cbgm_app_blackout_request r
       JOIN cbgm_sre_lead_apps s ON s.id = r.sre_lead_id
        SET r.approval_status = ?, r.sre_lead_remarks = ?, r.sre_lead_approval_time = NOW()
      WHERE r.id = ? AND LOWER(s.sre_lead_id) = LOWER(?) AND LOWER(r.approval_status) = 'open'`,
    [status, status === STATUS.rejected ? remarks : null, row.id, me]
  );
  if (done.affectedRows && status === STATUS.approved) {
    const start = `${row.start_date}:00`;
    const end = `${row.end_date}:00`;
    await conn.query(
      `INSERT INTO maintenance_window
         (APPLICATION_ID, MAINTENANCE_START_DT, MAINTENANCE_END_DT, MAINTENANCE_START_TIME, MAINTENANCE_END_TIME,
          CHANGE_DESCRIPTION, INCIDENT_OR_CHANGE_RECORD_INFO, isActive, IS_GREEN_ZONE_ACTIVE,
          REQUESTER_NAME, EMAIL, CREATER_NAME, CREATED_DT, LAST_UPDATED_DT)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, 0, ?, ?, ?, NOW(), NOW())`,
      [row.app_code, start, end, start.slice(11), end.slice(11), row.reason, SYSTEM_RECORD_INFO,
        row.requester_name || row.request_by, row.requester_email || null, row.request_by]
    );
  }
  return done.affectedRows;
}

module.exports = { STATUS, MAX_REMARKS, sreLeadOptions, waitingFor, mine, portalId, create, decide };
