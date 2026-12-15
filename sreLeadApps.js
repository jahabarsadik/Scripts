const { query } = require('../db');

// Shared by the SRE-Lead-approved requests (Application Blackout, Update SOP ID): who can approve, and who asks.

/** SRE Leads I can choose for an App Code (not myself):
 *  [{ value: cbgm_sre_lead_apps.id (as text), leadId: 1bank ID, name, label: "Name (1bank ID)" }] */
async function sreLeadOptions(appCode, me) {
  const rows = await query(
    `SELECT MIN(s.id) AS value, s.sre_lead_id AS lead_id,
            COALESCE(NULLIF(MAX(u.USERNAME), ''), NULLIF(TRIM(CONCAT_WS(' ', MAX(p.first_name), MAX(p.last_name))), ''), s.sre_lead_id) AS name
       FROM cbgm_sre_lead_apps s
       LEFT JOIN user u ON u.LOGINID = s.sre_lead_id
       LEFT JOIN cbgm_portal_users p ON p.\`1bank_id\` = s.sre_lead_id
      WHERE s.app_code = ? AND s.valid_id = 1 AND LOWER(s.sre_lead_id) <> LOWER(?)
      GROUP BY s.sre_lead_id
      ORDER BY name`,
    [appCode, String(me || '')]
  );
  return rows.map((r) => ({ value: String(r.value), leadId: r.lead_id, name: r.name, label: r.name !== r.lead_id ? `${r.name} (${r.lead_id})` : r.lead_id }));
}

/** The chosen SRE Lead (from sreLeadOptions), or { error } with the message to show */
async function chosenLead(appCode, sreLeadId, me) {
  const lead = (await sreLeadOptions(appCode, me)).find((l) => l.value === String(sreLeadId || '').trim());
  if (lead) return { lead };
  const [own] = await query('SELECT sre_lead_id FROM cbgm_sre_lead_apps WHERE id = ?', [String(sreLeadId || '')]);
  return { error: own && String(own.sre_lead_id).toLowerCase() === String(me).toLowerCase() ? 'You cannot be the SRE Lead for your own request' : 'Choose an SRE Lead from the list' };
}

/** cbgm_portal_users.id of an active portal user, or null */
async function portalId(loginId) {
  const [row] = await query('SELECT id FROM cbgm_portal_users WHERE `1bank_id` = ? AND valid_id = 1 ORDER BY id LIMIT 1', [loginId]);
  return row ? row.id : null;
}
const NOT_PORTAL_USER = 'Your 1bank ID is not in cbgm_portal_users. Log out and in again, or contact CBGM Support Team.';

/** Run a list query; [] (with a log line) when its table is not created yet on this environment */
const orEmptyWhenNoTable = (promise, what, script) => promise.catch((err) => {
  if (err.code !== 'ER_NO_SUCH_TABLE') throw err;
  console.error(`${what}: table missing, run ${script}`);
  return [];
});

module.exports = { sreLeadOptions, chosenLead, portalId, NOT_PORTAL_USER, orEmptyWhenNoTable };
