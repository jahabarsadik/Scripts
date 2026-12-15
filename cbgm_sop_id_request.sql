-- CBGM Update SOP ID requests: a new SOP ID for one alert (alert_criteria), approved / rejected by the App Code's SRE Lead.
-- Run once in cbgmdb (MariaDB) on each environment that does not have it yet, with an account allowed to CREATE.
-- Needs alert_criteria, cbgm_sre_lead_apps and cbgm_portal_users first (all InnoDB, for the foreign keys).
CREATE TABLE IF NOT EXISTS `cbgm_sop_id_request` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `alert_criteria_id` bigint(20) NOT NULL,              -- alert_criteria.alertCriteriaId (bigint there, so bigint here)
  `old_sop_id` varchar(100) DEFAULT NULL,               -- SOP ID when requested (empty when the alert had none)
  `new_sop_id` varchar(100) NOT NULL,
  `approval_status` varchar(50) NOT NULL,               -- e.g. Open / Approved / Rejected
  `sre_lead_id` int(11) NOT NULL,                       -- cbgm_sre_lead_apps.id (the SRE Lead asked to approve)
  `sre_lead_approval_time` datetime DEFAULT NULL,       -- set when the SRE Lead approves or rejects
  `sre_lead_remarks` varchar(500) DEFAULT NULL,         -- SRE Lead's remarks (e.g. reason for rejecting)
  `requested_by` int(11) NOT NULL,                      -- cbgm_portal_users.id
  `requested_time` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_sop_req_alert_criteria_id` (`alert_criteria_id`),
  KEY `idx_sop_req_sre_lead_id` (`sre_lead_id`),
  KEY `idx_sop_req_requested_by` (`requested_by`),
  CONSTRAINT `fk_cbgm_sop_req_alert_criteria` FOREIGN KEY (`alert_criteria_id`) REFERENCES `alert_criteria` (`alertCriteriaId`),
  CONSTRAINT `fk_cbgm_sop_req_sre_lead` FOREIGN KEY (`sre_lead_id`) REFERENCES `cbgm_sre_lead_apps` (`id`),
  CONSTRAINT `fk_cbgm_sop_req_requested_by` FOREIGN KEY (`requested_by`) REFERENCES `cbgm_portal_users` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8;
