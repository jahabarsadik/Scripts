const express = require('express');
const { query } = require('../../services/db');

// CBGM > Admin > Alert Config > Disable Alert Permanently (CBGM admins only, see index.js)
//   Choices from alert_criteria, ACTIVE alerts only (requiresnocupdate = 1):
//   App Code (ALERT_CRITERIA_HOSTGROUP) -> Alert Type (alertType) -> Alert Level (alertLevel) -> Criteria ID (ALERT_CRITERIA_UID)
//   Submit sets requiresnocupdate = 0 straight away (no approval, no end date).
//   Refused while the alert has an Alert Enable/Disable request in Queue (cbgm_alert_request): that request would
//   switch it back on later, so it must be cancelled first (Request Status page).
const router = express.Router();

const str = (v) => (v === undefined || v === null ? '' : String(v).trim());
const ACTIVE = 'requiresnocupdate = 1'; // BIT(1)

const distinct = (column, where, params) =>
  query(
    `SELECT DISTINCT ${column} AS v FROM alert_criteria
      WHERE ${[ACTIVE, ...where, `${column} IS NOT NULL AND ${column} <> ''`].join(' AND ')}
      ORDER BY ${column}`,
    params
  ).then((rows) => rows.map((r) => r.v));

// GET /api/cbgm/alert-disable/app-codes -> App Codes that have an active alert
router.get('/app-codes', async (req, res, next) => {
  try {
    res.json(await distinct('ALERT_CRITERIA_HOSTGROUP', [], []));
  } catch (err) {
    next(err);
  }
});

// GET /api/cbgm/alert-disable/alert-types?appCode=
router.get('/alert-types', async (req, res, next) => {
  try {
    res.json(await distinct('alertType', ['ALERT_CRITERIA_HOSTGROUP = ?'], [str(req.query.appCode)]));
  } catch (err) {
    next(err);
  }
});

// GET /api/cbgm/alert-disable/alert-levels?appCode=&alertType=
router.get('/alert-levels', async (req, res, next) => {
  try {
    res.json(await distinct('alertLevel', ['ALERT_CRITERIA_HOSTGROUP = ?', 'alertType = ?'], [str(req.query.appCode), str(req.query.alertType)]));
  } catch (err) {
    next(err);
  }
});

// The active alerts of an App Code / Alert Type / Alert Level, with how many Enable/Disable requests are in Queue
function activeCriteria(appCode, alertType, alertLevel, uid) {
  return query(
    `SELECT ac.alertCriteriaId AS id, ac.ALERT_CRITERIA_UID AS uid, ac.ALERT_CRITERIA_DESC AS description,
            ac.ALERT_CRITERIA_HOSTGROUP AS app_code, ac.alertType AS alert_type, ac.alertLevel AS alert_level, ac.SOP_ID AS sop_id,
            (SELECT COUNT(*) FROM cbgm_alert_request r WHERE r.alert_criteria_id = ac.alertCriteriaId AND r.update_status = 'Queue') AS queued
       FROM alert_criteria ac
      WHERE ac.${ACTIVE} AND ac.ALERT_CRITERIA_HOSTGROUP = ? AND ac.alertType = ? AND ac.alertLevel = ?${uid ? ' AND ac.ALERT_CRITERIA_UID = ?' : ''}
      ORDER BY ac.ALERT_CRITERIA_UID`,
    [appCode, alertType, alertLevel, ...(uid ? [uid] : [])]
  ).then((rows) => rows.map((r) => ({ ...r, queued: Number(r.queued) })));
}

// GET /api/cbgm/alert-disable/criteria?appCode=&alertType=&alertLevel= -> [{ id, uid, description, sop_id, queued }]
router.get('/criteria', async (req, res, next) => {
  try {
    res.json(await activeCriteria(str(req.query.appCode), str(req.query.alertType), str(req.query.alertLevel)));
  } catch (err) {
    next(err);
  }
});

// POST /api/cbgm/alert-disable  { appCode, alertType, alertLevel, uid } -> requiresnocupdate = 0
router.post('/', async (req, res, next) => {
  try {
    const b = req.body || {};
    const [appCode, alertType, alertLevel, uid] = [b.appCode, b.alertType, b.alertLevel, b.uid].map(str);
    if (!appCode || !alertType || !alertLevel || !uid) return res.status(422).json({ message: 'Choose the App Code, Alert Type, Alert Level and Criteria ID' });
    const [alert] = await activeCriteria(appCode, alertType, alertLevel, uid);
    if (!alert) return res.status(409).json({ message: 'This alert is not active any more (or does not exist). Refresh the lists.' });
    if (alert.queued) {
      return res.status(409).json({
        message: `This alert has ${alert.queued} Alert Enable/Disable request${alert.queued === 1 ? '' : 's'} in Queue, which would switch it on again. Cancel ${alert.queued === 1 ? 'it' : 'them'} first (Alert Management > Request Status).`,
      });
    }
    const done = await query(`UPDATE alert_criteria SET requiresnocupdate = 0, LAST_UPDATED_DT = NOW() WHERE alertCriteriaId = ? AND ${ACTIVE}`, [alert.id]);
    if (!done.affectedRows) return res.status(409).json({ message: 'This alert was changed a moment ago. Refresh the lists.' });
    console.log(`Alert disabled permanently by ${req.user.username}: ${alert.uid} (${appCode} ${alertType} ${alertLevel}, alertCriteriaId ${alert.id})`);
    res.json({ message: 'Alert disabled', alert: { uid: alert.uid, app_code: appCode, alert_type: alertType, alert_level: alertLevel } });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
