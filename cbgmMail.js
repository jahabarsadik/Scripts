// CBGM email notifications: who gets them and what they say. Delivery is in services/mail.js
// (PROD sends through sendmail; LOCAL / UAT save .eml files in the logs folder).
//   Alert Enable/Disable request   To: requester + all SRE Leads of the App Code   Cc: support
//   Update Threshold request       To: chosen SRE Lead                             Cc: requester + support
//   Application Blackout request   To: chosen SRE Lead                             Cc: (mail.cbgmDelegates only)
//   Blackout approve / reject      To: requester                                   Cc: SRE Lead
//   Threshold approve / reject     To: requester                                   Cc: support
//   Update SOP ID request          To: chosen SRE Lead                             Cc: (mail.cbgmDelegates only)
//   SOP ID approve / reject        To: requester                                   Cc: SRE Lead
//   Onboard New Alerts request     To: chosen SRE Lead                             Cc: requester
//   Request cancelled (My Request)  To: requester                                   Cc: SRE Lead (Tier-2: the approver, no delegates)
//   Alert Enable/Disable cancelled  To: requester                                   Cc: all SRE Leads of the App Code + who cancelled
//   Every send() also Cc's mail.cbgmDelegates (config.js)
//   (approval requests carry a link to CBGM Portal > My Approval: config portalUrl)
//   Alerts onboarded (CBGM Team)   To: requester(s) + SRE Lead(s)                 Cc: CBGM approver + support
const { query } = require('../db');
const { sendMail, addressOf, supportAddress } = require('../mail');
const logger = require('../logger');
const config = require('../../config/config');
const alertReviewers = require('./alertReviewers');

// Link to CBGM Portal > My Approval (config portalUrl); null when portalUrl is not set
// Every CBGM email: sender mail.cbgmFrom, Cc mail.cbgmDelegates added to each one's own Cc
const send = (m) => sendMail({ ...m, from: config.mail.cbgmFrom, cc: [...(m.cc || []), ...((config.mail && config.mail.cbgmDelegates) || [])] });
// Tier-2 Journey request / decision emails: the same sender, but without mail.cbgmDelegates in Cc
const sendWithoutDelegates = (m) => sendMail({ ...m, from: config.mail.cbgmFrom, cc: m.cc || [] });
// Approval email subjects carry the count, e.g. "(2 services)", "(1 alert)" (not repeated in the body)
const count = (n, word) => `(${n} ${word}${n === 1 ? '' : 's'})`;
const myApprovalUrl = () => (config.portalUrl ? `${config.portalUrl}/CBGM/my-approvals` : null);
const APPROVAL_LINK = () => ({ label: 'Open My Approval in CBGM Portal', url: myApprovalUrl() });
// Approval requests: ask the approver to click the My Approval link (or open the page when there is no link)
const askToApprove = (who) => (myApprovalUrl()
  ? `${who}: please click the "Open My Approval in CBGM Portal" link below to approve or reject this request.`
  : `${who}: please open My Approval in the CBGM Portal to approve or reject this request.`);

const esc = (v) =>
  String(v === undefined || v === null || v === '' ? '—' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const plain = (v) => (v === undefined || v === null || v === '' ? '—' : String(v));
const who = (user) => (user.full_name && user.full_name !== user.username ? `${user.full_name} (${user.username})` : user.username);

// Threshold edits: one row per changed value with its current and new value (Consecutive Point / Fail Rate % /
// Threshold Value). list = [{ old: { low, failure, high }, now: { low, failure, high }, ... }]; lead(x) / tail(x) = the
// cells before Field / after New value
const THRESHOLD_FIELDS = [['low', 'Consecutive Point'], ['failure', 'Fail Rate %'], ['high', 'Threshold Value']];
const thresholdChangeRows = (list, lead, tail = () => []) => list.flatMap((x) => THRESHOLD_FIELDS
  .filter(([k]) => String(x.old[k] ?? '') !== String(x.now[k] ?? ''))
  .map(([k, label]) => [...lead(x), label, plain(x.old[k]), plain(x.now[k]), ...tail(x)]));

/** Active SRE Lead 1bank IDs for an App Code (cbgm_sre_lead_apps.sre_lead_id) */
async function sreLeadIds(appCode) {
  const rows = await query('SELECT DISTINCT sre_lead_id FROM cbgm_sre_lead_apps WHERE app_code = ? AND valid_id = 1', [appCode]);
  return rows.map((r) => r.sre_lead_id);
}

// ---- message layout ----

const TABLE = 'border-collapse:collapse;font-size:13px;margin:8px 0 16px';
const TH = 'text-align:left;background:#f1f3f5;border:1px solid #dee2e6;padding:6px 10px;white-space:nowrap';
const TD = 'border:1px solid #dee2e6;padding:6px 10px';

/** Two-column details table: [['App Code', 'APP1'], ...] */
const fieldsHtml = (fields) =>
  `<table style="${TABLE}">${fields.map(([k, v]) => `<tr><th style="${TH}">${esc(k)}</th><td style="${TD}">${esc(v)}</td></tr>`).join('')}</table>`;
const fieldsText = (fields) => fields.map(([k, v]) => `${k}: ${plain(v)}`).join('\n');

/** Grid: headers ['Service', ...], rows [['Login API', ...], ...] */
const gridHtml = (headers, rows) =>
  `<table style="${TABLE}"><tr>${headers.map((h) => `<th style="${TH}">${esc(h)}</th>`).join('')}</tr>${rows
    .map((r) => `<tr>${r.map((v) => `<td style="${TD}">${esc(v)}</td>`).join('')}</tr>`)
    .join('')}</table>`;
const gridText = (headers, rows) => rows.map((r) => r.map((v, i) => `${headers[i]}: ${plain(v)}`).join(' | ')).join('\n');

/** link (optional): { label, url } -> a red button under the details, and the address in the text version */
function layout({ title, intro, sections, link }) {
  const button = link && link.url
    ? `<p style="margin:20px 0"><a href="${esc(link.url)}" style="background:#c00000;color:#ffffff;text-decoration:none;padding:9px 18px;border-radius:6px;font-weight:600;display:inline-block">${esc(link.label)}</a></p>
<p style="color:#6c757d;font-size:12px;margin-top:-8px">Or open: <a href="${esc(link.url)}">${esc(link.url)}</a></p>`
    : '';
  const html = `<!doctype html><html><body style="font-family:Segoe UI,Arial,sans-serif;color:#212529;font-size:14px">
<h2 style="font-size:18px;color:#c00000;margin:0 0 12px">${esc(title)}</h2>
<p>${esc(intro)}</p>
${sections.map((s) => (s.heading ? `<h3 style="font-size:14px;margin:16px 0 4px">${esc(s.heading)}</h3>` : '') + s.html).join('\n')}
${button}
<p style="color:#6c757d;font-size:12px;margin-top:24px">This is an automated message from the CBGM Portal. Please do not reply.<br>
CBGM Support Team &lt;${esc(supportAddress())}&gt;</p>
</body></html>`;
  const text = [title, '', intro, '', ...sections.map((s) => (s.heading ? `${s.heading}\n` : '') + s.text + '\n'),
    ...(link && link.url ? [`${link.label}: ${link.url}`, ''] : []),
    'This is an automated message from the CBGM Portal.', `CBGM Support Team <${supportAddress()}>`].join('\n');
  return { html, text };
}

/** Run a notification without ever failing the caller */
function fire(name, work) {
  Promise.resolve()
    .then(work)
    .catch((err) => logger.backend.error(`Email notification "${name}" failed: ${err.stack || err.message}`));
}

// ---- notifications ----

/** Alert Enable/Disable request submitted */
function alertRequestSubmitted({ action, appCode, alertLevel, alertType, criteriaUid, disableDate, enableDate, user }) {
  fire('alert request', async () => {
    const leads = await sreLeadIds(appCode);
    const verb = action === 'disable' ? 'Disable' : 'Enable';
    const fields = [
      ['Request', `Alert ${verb}`],
      ['App Code', appCode],
      ['Alert Level', alertLevel],
      ['Alert Type', alertType],
      ['Criteria ID', criteriaUid],
      ...(action === 'disable' ? [['Alert Disable Date', disableDate]] : []),
      ['Alert Enable Date', enableDate],
      ['Requested By', who(user)],
      ['Status', 'Queue'],
    ];
    const { html, text } = layout({
      title: `Alert ${verb} Request submitted`,
      intro: `${who(user)} has submitted a request to ${verb.toLowerCase()} an alert for ${appCode}.`,
      sections: [{ html: fieldsHtml(fields), text: fieldsText(fields) }],
    });
    await send({
      to: [addressOf(user.username), ...leads.map(addressOf)],
      cc: [supportAddress()],
      subject: `[CBGM] Alert ${verb} Request - ${appCode} - ${criteriaUid}`,
      text,
      html,
    });
  });
}

/** Update Threshold request submitted (waiting for the chosen SRE Lead) */
function thresholdRequested({ appCode, hoursType, lead, changes, user }) {
  fire('threshold request', async () => {
    // one row per changed value: current value and new value
    const headers = ['Service Name', 'Alert Type', 'Alert Level', 'Field', 'Current value', 'New value'];
    const rows = thresholdChangeRows(
      changes.map(({ s, updated }) => ({ s, old: { low: s.low, failure: s.failure, high: s.high }, now: updated })),
      (x) => [x.s.service_name, x.s.alert_type, x.s.alert_level]
    );
    const fields = [
      ['App Code', appCode],
      ['Hours Type', hoursType],
      ['SRE Lead (Approver)', lead.name && lead.name !== lead.id ? `${lead.name} (${lead.id})` : lead.id],
      ['Requested By', who(user)],
      ['Status', 'Open – waiting for approval'],
    ];
    const { html, text } = layout({
      title: `Update Threshold request for ${appCode}`,
      intro: `${who(user)} has requested threshold changes for ${appCode} (${hoursType}). ${askToApprove('SRE Lead')}`,
      sections: [
        { html: fieldsHtml(fields), text: fieldsText(fields) },
        { heading: 'Requested changes (current value and new value)', html: gridHtml(headers, rows), text: gridText(headers, rows) },
      ],
      link: APPROVAL_LINK(), // approval request: straight to My Approval
    });
    await send({
      to: [addressOf(lead.id)],
      cc: [addressOf(user.username), supportAddress()],
      subject: `[CBGM] Update Threshold Approval Required ${count(changes.length, 'service')} - ${appCode} (${hoursType})`,
      text,
      html,
    });
  });
}

const personLabel = (id, name) => (name && name !== id ? `${name} (${id})` : id || '');

/** Application Blackout request submitted: waiting for the chosen SRE Lead (cbgm_app_blackout_request, Open) */
function blackoutRequested({ appCode, startDate, endDate, reason, lead, user }) {
  fire('blackout request', async () => {
    const fields = [
      ['App Code', appCode],
      ['Blackout Start (SGT)', startDate],
      ['Blackout End (SGT)', endDate],
      ['Reason', reason],
      ['SRE Lead (Approver)', lead.label],
      ['Requested By', who(user)],
      ['Status', 'Open – waiting for approval'],
    ];
    const { html, text } = layout({
      title: `Application Blackout request for ${appCode}`,
      intro: `${who(user)} has requested an application blackout for ${appCode}. ${askToApprove('SRE Lead')}`,
      sections: [{ html: fieldsHtml(fields), text: fieldsText(fields) }],
      link: APPROVAL_LINK(), // approval request: straight to My Approval
    });
    await send({
      to: [addressOf(lead.leadId)],
      cc: [], // send() adds mail.cbgmDelegates
      subject: `[CBGM] Application Blackout Approval Required - ${appCode} - ${startDate} to ${endDate}`,
      text,
      html,
    });
  });
}

/**
 * Application Blackout requests approved / rejected by an SRE Lead (rows as listed on My Approval, each with
 * `status` and `remarks`). One email per requester; Cc the SRE Lead (and mail.cbgmDelegates).
 */
function blackoutDecided({ rows, approver }) {
  const byRequester = new Map();
  rows.forEach((r) => byRequester.set(r.request_by, [...(byRequester.get(r.request_by) || []), r]));
  byRequester.forEach((list, requester) => fire('blackout decision', async () => {
    const approved = list.filter((r) => r.status === 'Approved').length;
    const rejected = list.length - approved;
    const outcome = approved && rejected ? 'Approved / Rejected' : approved ? 'Approved' : 'Rejected';
    const headers = ['Decision', 'App Code', 'Blackout Start (SGT)', 'Blackout End (SGT)', 'Reason', 'Requested On', ...(rejected ? ['Rejected Remarks'] : [])];
    const grid = list.map((r) => [r.status, r.app_code, r.start_date, r.end_date, r.reason, r.requested_time, ...(rejected ? [r.status === 'Rejected' ? r.remarks : ''] : [])]);
    const appCodes = [...new Set(list.map((r) => r.app_code))].join(', ');
    const { html, text } = layout({
      title: `Application Blackout request ${outcome.toLowerCase()}`,
      intro: `${who(approver)} (SRE Lead) has ${approved ? `approved ${approved}` : ''}${approved && rejected ? ' and ' : ''}${rejected ? `rejected ${rejected}` : ''} application blackout request${list.length === 1 ? '' : 's'} from ${personLabel(requester, list[0].requester_name)} for ${appCodes}.${approved ? ' Approved windows are now in Maintenance Window.' : ''}`,
      sections: [{ html: gridHtml(headers, grid), text: gridText(headers, grid) }],
    });
    await send({
      to: [list[0].requester_email || addressOf(requester)],
      cc: [addressOf(approver.username)], // the SRE Lead; send() adds mail.cbgmDelegates
      subject: `[CBGM] Application Blackout ${outcome} ${count(list.length, 'request')} - ${appCodes}`,
      text,
      html,
    });
  }));
}

/**
 * Update Threshold requests approved / rejected. rows: config_service_threshold_history rows (as listed on
 * My Approval) each with `status` 'Approved' | 'Rejected'. One email per requester.
 */
// One Submit on My Approval = ONE email with every decision, to all their requesters (Requested By column)
const requesterLabel = (id, name) => (name && name !== id ? `${name} (${id})` : id || '');

function thresholdDecided({ rows, approver }) {
  fire('threshold decision', async () => {
    // one row per changed value: current value (before the request) and new value (requested)
    const approved = rows.filter((r) => r.status === 'Approved').length;
    const rejected = rows.length - approved;
    // Rejected Remarks (config_service_threshold_history.approver_remarks): a column when a change was rejected
    const headers = ['Decision', 'App Code', 'Hours Type', 'Service Name', 'Alert Type', 'Alert Level', 'Field', 'Current value', 'New value', 'Requested By', 'Requested On', ...(rejected ? ['Rejected Remarks'] : [])];
    const outcome = approved && rejected ? 'Approved / Rejected' : approved ? 'Approved' : 'Rejected';
    const grid = thresholdChangeRows(
      rows.map((r) => ({ r, old: { low: r.old_low, failure: r.old_failure, high: r.old_high }, now: { low: r.new_low, failure: r.new_failure, high: r.new_high } })),
      (x) => [x.r.status, x.r.app_code, x.r.peak_hours, x.r.service_name, x.r.alert_type, x.r.alert_level],
      (x) => [requesterLabel(x.r.request_by, x.r.requester_name), x.r.requested_time, ...(rejected ? [x.r.status === 'Rejected' ? plain(x.r.remarks) : ''] : [])]
    );
    const appCodes = [...new Set(rows.map((r) => r.app_code))].join(', ');
    const { html, text } = layout({
      title: `Update Threshold request ${outcome.toLowerCase()}`,
      intro: `${who(approver)} has ${approved ? `approved ${approved}` : ''}${approved && rejected ? ' and ' : ''}${rejected ? `rejected ${rejected}` : ''} threshold change${rows.length === 1 ? '' : 's'} for ${appCodes}.${approved ? ' Approved values are now in effect.' : ''}`,
      sections: [{ html: gridHtml(headers, grid), text: gridText(headers, grid) }],
    });
    await send({
      to: [...new Set(rows.map((r) => r.request_by).filter(Boolean))].map(addressOf),
      cc: [supportAddress()],
      subject: `[CBGM] Update Threshold ${outcome} ${count(rows.length, 'change')} - ${appCodes}`,
      text,
      html,
    });
  });
}

/** Update SOP ID request submitted (cbgm_sop_id_request, Open): waiting for the chosen SRE Lead.
 *  changes: [{ c: { uid, service_name, alert_type, alert_level, sop_id }, sopId }] */
function sopRequested({ appCode, changes, lead, user }) {
  fire('SOP ID request', async () => {
    const headers = ['Service Name', 'Alert Type', 'Alert Level', 'Criteria ID', 'Current SOP ID', 'New SOP ID'];
    const rows = changes.map(({ c, sopId }) => [c.service_name, c.alert_type, c.alert_level, c.uid, plain(c.sop_id), sopId]);
    const fields = [
      ['App Code', appCode],
      ['SRE Lead (Approver)', lead.label],
      ['Requested By', who(user)],
      ['Status', 'Open – waiting for approval'],
    ];
    const { html, text } = layout({
      title: `Update SOP ID request for ${appCode}`,
      intro: `${who(user)} has requested SOP ID changes for ${appCode}. ${askToApprove('SRE Lead')}`,
      sections: [
        { html: fieldsHtml(fields), text: fieldsText(fields) },
        { heading: 'Requested changes (current and new SOP ID)', html: gridHtml(headers, rows), text: gridText(headers, rows) },
      ],
      link: APPROVAL_LINK(), // approval request: straight to My Approval
    });
    await send({
      to: [addressOf(lead.leadId)],
      cc: [], // send() adds mail.cbgmDelegates
      subject: `[CBGM] Update SOP ID Approval Required ${count(changes.length, 'alert')} - ${appCode}`,
      text,
      html,
    });
  });
}

/** Update SOP ID requests approved / rejected by an SRE Lead (rows as listed on My Approval, with `status` and
 *  `remarks`). One email per requester; Cc the SRE Lead (and mail.cbgmDelegates). */
function sopDecided({ rows, approver }) {
  const byRequester = new Map();
  rows.forEach((r) => byRequester.set(r.request_by, [...(byRequester.get(r.request_by) || []), r]));
  byRequester.forEach((list, requester) => fire('SOP ID decision', async () => {
    const approved = list.filter((r) => r.status === 'Approved').length;
    const rejected = list.length - approved;
    const outcome = approved && rejected ? 'Approved / Rejected' : approved ? 'Approved' : 'Rejected';
    const headers = ['Decision', 'App Code', 'Service Name', 'Alert Type', 'Alert Level', 'Criteria ID', 'Current SOP ID', 'New SOP ID', 'Requested On', ...(rejected ? ['Rejected Remarks'] : [])];
    const grid = list.map((r) => [r.status, r.app_code, r.service_name, r.alert_type, r.alert_level, r.uid, plain(r.old_sop_id), r.new_sop_id, r.requested_time, ...(rejected ? [r.status === 'Rejected' ? r.remarks : ''] : [])]);
    const appCodes = [...new Set(list.map((r) => r.app_code))].join(', ');
    const { html, text } = layout({
      title: `Update SOP ID request ${outcome.toLowerCase()}`,
      intro: `${who(approver)} (SRE Lead) has ${approved ? `approved ${approved}` : ''}${approved && rejected ? ' and ' : ''}${rejected ? `rejected ${rejected}` : ''} SOP ID change${list.length === 1 ? '' : 's'} requested by ${personLabel(requester, list[0].requester_name)} for ${appCodes}.${approved ? ' Approved SOP IDs are now in effect.' : ''}`,
      sections: [{ html: gridHtml(headers, grid), text: gridText(headers, grid) }],
    });
    await send({
      to: [list[0].requester_email || addressOf(requester)],
      cc: [addressOf(approver.username)], // the SRE Lead; send() adds mail.cbgmDelegates
      subject: `[CBGM] Update SOP ID ${outcome} ${count(list.length, 'alert')} - ${appCodes}`,
      text,
      html,
    });
  }));
}

/** Onboard New Alerts request submitted (one row per service / alert type / alert level) */
function onboardingRequested({ cluster, appCode, indexName, lead, rows, user }) {
  fire('onboarding', async () => {
    const headers = ['Service', 'Hour Type', 'Alert Type', 'Alert Level', 'Configure', 'Consecutive Point', 'Operator', 'Threshold / Fail Rate', 'SNOC Alert', 'Remarks'];
    const grid = rows.map((r) => [
      r.service_name, r.hour_type, r.alert_type, r.alert_level, r.configure ? 'Yes' : 'No',
      r.configure ? r.consecutive_points : '', r.configure ? r.operator : '', r.configure ? r.threshold : '',
      r.configure ? (r.snoc ? 'Yes' : 'No') : '', r.remarks,
    ]);
    const fields = [
      ['CBGM Cluster', cluster],
      ['App Code', appCode],
      ['Index Name', indexName],
      ['SRE Lead (Approver)', lead.name && lead.name !== lead.id ? `${lead.name} (${lead.id})` : lead.id],
      ['Requested By', who(user)],
      ['Status', 'Open – waiting for approval'],
    ];
    const { html, text } = layout({
      title: `Onboard New Alerts request for ${appCode}`,
      intro: `${who(user)} has requested new alerts for ${appCode} (${indexName}). ${askToApprove('SRE Lead')}`,
      sections: [
        { html: fieldsHtml(fields), text: fieldsText(fields) },
        { heading: 'Requested alerts', html: gridHtml(headers, grid), text: gridText(headers, grid) },
      ],
      link: APPROVAL_LINK(), // approval request: straight to My Approval
    });
    await send({
      to: [addressOf(lead.id)],
      cc: [addressOf(user.username)],
      subject: `[CBGM] Onboard New Alerts Approval Required ${count(rows.length, 'alert')} - ${appCode}`,
      text,
      html,
    });
  });
}

/** CBGM Team approved onboarding requests: the alerts now in alert_criteria / config_service_threshold */
function onboardingCompleted({ alerts, requesters, leads, approver }) {
  fire('onboarding completed', async () => {
    const headers = ['App Code', 'Service', 'Alert Type', 'Alert Level', 'Consecutive Point', 'Operator', 'Threshold / Fail Rate', 'SNOC Alert', 'Alert Criteria ID'];
    const rows = alerts.map((a) => [
      a.app_code, a.service_name, a.alert_type, a.alert_level, a.consecutive_points, a.operator,
      a.alert_type === 'FAIL_RATE' ? `${a.threshold}%` : a.threshold, a.snoc ? 'Yes' : 'No', a.uid,
    ]);
    const appCodes = [...new Set(alerts.map((a) => a.app_code))].join(', ');
    const { html, text } = layout({
      title: `Alerts onboarded – ${appCodes}`,
      intro: `The following alerts have been onboarded successfully (approved by ${who(approver)}, CBGM Team).`,
      sections: [{ heading: `Onboarded alerts (${alerts.length})`, html: gridHtml(headers, rows), text: gridText(headers, rows) }],
    });
    await send({
      to: [...new Set([...requesters, ...leads].filter(Boolean))].map(addressOf),
      cc: [addressOf(approver.username), supportAddress()],
      subject: `[CBGM] Alerts onboarded successfully - ${appCodes}`,
      text,
      html,
    });
  });
}

/** SRE Lead approved onboarding requests: now waiting for the CBGM Team (config.js CBGMAlertReviewer) */
function onboardingReviewRequested({ rows, lead }) {
  fire('onboarding review', async () => {
    const reviewers = await alertReviewers.withEmail();
    if (!reviewers.length) {
      logger.backend.warn('Onboarding review email: no CBGM reviewers (config.js CBGMAlertReviewer, active cbgm_portal_users)');
      return;
    }
    const headers = ['App Code', 'Index Name', 'Service', 'Alert Type', 'Alert Level', 'Consecutive Point', 'Operator', 'Threshold / Fail Rate', 'SNOC Alert', 'Requested By', 'SRE Lead Remarks'];
    const grid = rows.map((r) => [
      r.app_code, r.index_name, r.service_name, r.alert_type, r.alert_level, r.consecutive_points, r.operator,
      r.threshold, r.snoc_flag ? 'Yes' : 'No', r.requester_name && r.requester_name !== r.request_by ? `${r.requester_name} (${r.request_by})` : r.request_by,
      r.sre_lead_remarks,
    ]);
    const appCodes = [...new Set(rows.map((r) => r.app_code))].join(', ');
    const { html, text } = layout({
      title: `Onboard New Alerts waiting for CBGM Team approval – ${appCodes}`,
      intro: `${who(lead)} (SRE Lead) has approved new alert requests for ${appCodes}. ${askToApprove('CBGM Team')}`,
      sections: [{ heading: 'Requests approved by the SRE Lead', html: gridHtml(headers, grid), text: gridText(headers, grid) }],
      link: APPROVAL_LINK(),
    });
    await send({
      to: reviewers.map((r) => r.email || addressOf(r.id)),
      cc: [...new Set(rows.map((r) => r.request_by).filter(Boolean))].map(addressOf).concat(addressOf(lead.username)),
      subject: `[CBGM] Onboard New Alerts Approval Required (CBGM Team) ${count(rows.length, 'alert')} - ${appCodes}`,
      text,
      html,
    });
  });
}

/** A requester cancelled their Open request on My Request. details: [[label, value], ...]; leads: 1bank IDs for Cc */
function requestCancelled({ label, details, leads, noDelegates, user }) {
  fire('request cancelled', async () => {
    const appCode = (details.find(([k]) => k === 'App Code') || [])[1] || '';
    const fields = [...details, ['Cancelled By', who(user)], ['Status', 'Cancelled']];
    const { html, text } = layout({
      title: `${label} request cancelled${appCode ? ` – ${appCode}` : ''}`,
      intro: `${who(user)} has cancelled their ${label} request${appCode ? ` for ${appCode}` : ''}. It no longer needs approval.`,
      sections: [{ html: fieldsHtml(fields), text: fieldsText(fields) }],
    });
    await (noDelegates ? sendWithoutDelegates : send)({
      to: [addressOf(user.username)],
      cc: [...new Set(leads)].map(addressOf), // send() adds mail.cbgmDelegates; Tier-2 Journey: the approver only
      subject: `[CBGM] ${label} Request Cancelled${appCode ? ` - ${appCode}` : ''}`,
      text,
      html,
    });
  });
}

/** An Alert Enable/Disable request in Queue was cancelled (My Request or Request Status). request: the
 *  cbgm_alert_request row as listed (app_code, alert_type, alert_level, criteria_uid, action, dates, request_by) */
function alertRequestCancelled({ request: r, user }) {
  fire('alert request cancelled', async () => {
    const leads = await sreLeadIds(r.app_code);
    const verb = r.action === 'disable' ? 'Disable' : 'Enable';
    const byRequester = String(r.request_by || '').toLowerCase() === String(user.username).toLowerCase();
    const fields = [
      ['Request', `Alert ${verb}`],
      ['App Code', r.app_code],
      ['Alert Level', r.alert_level],
      ['Alert Type', r.alert_type],
      ['Criteria ID', r.criteria_uid],
      ...(r.action === 'disable' ? [['Alert Disable Date', r.start_date], ['Alert Enable Date', r.end_date]] : [['Alert Enable Date', r.start_date]]),
      ['Requested By', requesterLabel(r.request_by, r.requester_name)],
      ['Requested On', r.request_date],
      ['Cancelled By', who(user)],
      ['Status', 'Cancel'],
    ];
    const { html, text } = layout({
      title: `Alert ${verb} Request cancelled`,
      intro: byRequester
        ? `${who(user)} has cancelled their request to ${verb.toLowerCase()} an alert for ${r.app_code}. The alert will not be changed.`
        : `${who(user)} has cancelled the request by ${requesterLabel(r.request_by, r.requester_name)} to ${verb.toLowerCase()} an alert for ${r.app_code}. The alert will not be changed.`,
      sections: [{ html: fieldsHtml(fields), text: fieldsText(fields) }],
    });
    await send({
      to: [addressOf(r.request_by || user.username)],
      cc: [...new Set([...leads, ...(byRequester ? [] : [user.username])])].map(addressOf), // send() adds mail.cbgmDelegates
      subject: `[CBGM] Alert ${verb} Request Cancelled - ${r.app_code} - ${r.criteria_uid}`,
      text,
      html,
    });
  });
}

// ---- Tier-2 Journey approval (c2e_mtj_journey_app_request) ----

const TIER2_TYPES = { response_time: 'Response Time', throughput: 'Throughput', technical_error: 'Technical Error', business_error: 'Business Error' };
const tier2Type = (t) => TIER2_TYPES[t] || t;
const personText = (id, name) => (name && name !== id ? `${name} (${id})` : id);
// Edit request: the changed fields as a Field | Current value | New value grid (Alert Type as on the page)
const CHANGE_HEADERS = ['Field', 'Current value', 'New value'];
const changeGrid = (changes) => (changes || []).map((c) => [c.label, c.key === 'monitoring_type' ? tier2Type(c.from) : c.from || '—', c.key === 'monitoring_type' ? tier2Type(c.to) : c.to || '—']);
const changeSection = (heading, changes) => (changes && changes.length
  ? [{ heading, html: gridHtml(CHANGE_HEADERS, changeGrid(changes)), text: gridText(CHANGE_HEADERS, changeGrid(changes)) }]
  : []);

/** Add Tier-2 Journey submitted: to the chosen approver, Cc the requester only (no mail.cbgmDelegates). rows: the request values (one per Alert Type) */
function tier2Requested({ rows, approver, user, edit = false, changes = [] }) {
  fire('tier2 request', async () => {
    const appCodes = [...new Set(rows.map((r) => r.app_code))].join(', ');
    // Edit: one journey with its new values and the Active / Inactive asked for
    const headers = ['App Code', 'MTJ Journey', 'Health Check ID', 'Service Name', 'Alert Type', 'Kafka Name', 'Journey Name', ...(edit ? ['Status'] : [])];
    const grid = rows.map((r) => [r.app_code, r.mtj_journey, r.health_id, r.service_name, tier2Type(r.monitoring_type), r.kafka_name, r.journey_name, ...(edit ? [r.status] : [])]);
    const fields = [
      ['Request Type', edit ? 'Edit' : 'Add'],
      ['App Code', appCodes],
      ['Approver', personText(approver.id, approver.name)],
      ['Requested By', who(user)],
      ['Status', 'Open – waiting for approval'],
    ];
    const { html, text } = layout({
      title: `Tier-2 Journey request for ${appCodes}`,
      intro: edit
        ? `${who(user)} has requested a change to Tier-2 Journey ${rows[0].health_id} (${appCodes}). ${askToApprove('Approver')}`
        : `${who(user)} has requested ${rows.length === 1 ? 'a new Tier-2 Journey' : `${rows.length} new Tier-2 Journeys`} for ${appCodes}. ${askToApprove('Approver')}`,
      sections: [
        { html: fieldsHtml(fields), text: fieldsText(fields) },
        ...(edit ? changeSection(`What changes (${changes.length} field${changes.length === 1 ? '' : 's'})`, changes) : []),
        { heading: edit ? 'Tier-2 Journey after the change' : 'Requested Tier-2 Journeys', html: gridHtml(headers, grid), text: gridText(headers, grid) },
      ],
      link: APPROVAL_LINK(),
    });
    await sendWithoutDelegates({
      to: [addressOf(approver.id)],
      cc: [addressOf(user.username)],
      subject: `[CBGM] Tier-2 Journey ${edit ? 'Edit ' : ''}Approval Required ${count(rows.length, 'journey')} - ${appCodes}`,
      text,
      html,
    });
  });
}

/** Tier-2 Journey requests approved / rejected: one email per requester listing every decision (with remarks); no Cc */
function tier2Decided({ rows, approver }) {
  fire('tier2 decision', async () => {
    const headers = ['Decision', 'Request Type', 'App Code', 'MTJ Journey', 'Health Check ID', 'Service Name', 'Alert Type', 'Remarks', 'Requested By', 'Requested On'];
    const approved = rows.filter((r) => r.status === 'Approved').length;
    const rejected = rows.length - approved;
    const outcome = approved && rejected ? 'Approved / Rejected' : approved ? 'Approved' : 'Rejected';
    const grid = rows.map((r) => [r.status, r.request_type || 'Add', r.app_code, r.mtj_journey, r.health_id, r.service_name, tier2Type(r.monitoring_type), r.status === 'Rejected' ? r.remarks : '', requesterLabel(r.requester_by, r.requester_name), r.requested_time]);
    const appCodes = [...new Set(rows.map((r) => r.app_code))].join(', ');
    const { html, text } = layout({
      title: `Tier-2 Journey request ${outcome.toLowerCase()}`,
      intro: `${who(approver)} has ${approved ? `approved ${approved}` : ''}${approved && rejected ? ' and ' : ''}${rejected ? `rejected ${rejected}` : ''} Tier-2 Journey request${rows.length === 1 ? '' : 's'} for ${appCodes}.${approved ? ' Approved journeys (and changes) are now in the Tier-2 Journey list.' : ''}`,
      sections: [
        { html: gridHtml(headers, grid), text: gridText(headers, grid) },
        // each Edit request: the fields it changes
        ...rows.filter((r) => r.changes && r.changes.length).flatMap((r) => changeSection(`Edit ${r.health_id} (${r.status}): changed fields`, r.changes)),
      ],
    });
    await sendWithoutDelegates({
      to: [...new Set(rows.map((r) => r.requester_by).filter(Boolean))].map(addressOf),
      cc: [],
      subject: `[CBGM] Tier-2 Journey ${outcome} ${count(rows.length, 'journey')} - ${appCodes}`,
      text,
      html,
    });
  });
}

module.exports = { requestCancelled, alertRequestCancelled, tier2Requested, tier2Decided, alertRequestSubmitted, thresholdRequested, blackoutRequested, blackoutDecided, thresholdDecided, sopRequested, sopDecided, onboardingRequested, onboardingReviewRequested, onboardingCompleted };
