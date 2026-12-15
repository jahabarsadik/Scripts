-- CBGM App Blackout requests: an App Code's blackout window, raised by a portal user and approved / rejected by its SRE Lead.
-- Run once in cbgmdb (MariaDB) on each environment that does not have it yet, with an account allowed to CREATE.
-- Needs cbgm_sre_lead_apps and cbgm_portal_users first (both InnoDB, for the foreign keys).
CREATE TABLE IF NOT EXISTS `cbgm_app_blackout_request` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `app_code` varchar(100) NOT NULL,
  `blackout_start_time` datetime NOT NULL,
  `blackout_end_time` datetime NOT NULL,
  `blackout_reason` varchar(2000) NOT NULL,
  `approval_status` varchar(50) NOT NULL,               -- e.g. Open / Approved / Rejected
  `sre_lead_id` int(11) NOT NULL,                       -- cbgm_sre_lead_apps.id (the SRE Lead asked to approve)
  `sre_lead_approval_time` datetime DEFAULT NULL,       -- set when the SRE Lead approves or rejects
  `sre_lead_remarks` varchar(500) DEFAULT NULL,         -- SRE Lead's remarks (e.g. reason for rejecting)
  `requested_by` int(11) NOT NULL,                      -- cbgm_portal_users.id
  `requested_time` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_blackout_app_code` (`app_code`),
  KEY `idx_blackout_sre_lead_id` (`sre_lead_id`),
  KEY `idx_blackout_requested_by` (`requested_by`),
  CONSTRAINT `fk_cbgm_blackout_sre_lead` FOREIGN KEY (`sre_lead_id`) REFERENCES `cbgm_sre_lead_apps` (`id`),
  CONSTRAINT `fk_cbgm_blackout_requested_by` FOREIGN KEY (`requested_by`) REFERENCES `cbgm_portal_users` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8;
