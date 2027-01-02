import { createContext, useContext } from 'react';

// CBGM pages: one list used by the top menu (components/navConfig.js) and the routes (App.jsx).
// `group` = menu group shown in the breadcrumb; `adminOnly` pages need an administrator.
// `headerLink` = another page's key, shown as a button in the red header.
// `tables` = existing cbgmdb tables the page is expected to work with (for developers; not shown on the page).

export const CBGM_PAGES = {
  onboardAlerts: {
    viewerHidden: true, // CBGM role VIEWER: hidden (add / update page; services/cbgm/cbgmRole.js)
    path: 'alerts/onboard',
    group: 'Alert Management',
    title: 'Onboard New Alerts',
    subtitle: 'Request monitoring alerts for a service',
    icon: 'bi-plus-circle',
    tables: ['alert_onboard_request', 'cbgm_daily_service_monitoring', 'cbgm_daily_index'],
  },
  onboardStatus: {
    path: 'alerts/view', // Alert Management menu: administrators see every App Code, others their own
    group: 'Alert Management',
    title: 'View Alert Onboarded Status',
    subtitle: 'Services and where their onboarding request stands',
    icon: 'bi-eye',
    tables: ['cbgm_daily_service_monitoring', 'alert_onboard_request', 'config_service_threshold', 'cbgm_daily_index'],
  },
  alertRequests: {
    viewerHidden: true, // CBGM role VIEWER: hidden (add / update page; services/cbgm/cbgmRole.js)
    path: 'alerts/requests',
    group: 'Alert Management',
    title: 'Alert Enable/Disable Requests',
    subtitle: 'Request to enable or disable an alert for a period',
    icon: 'bi-toggles',
    tables: ['cbgm_alert_request', 'alert_criteria'],
  },
  alertRequestStatus: {
    path: 'alerts/requests/status',
    group: 'Alert Management',
    parent: 'alertRequests',
    title: 'Alert Enable/Disable Request Status',
    subtitle: 'Track enable/disable requests and their approval',
    icon: 'bi-list-check',
    tables: ['cbgm_alert_request', 'cbgm_alert_request_audit_user_action'],
  },
  updateThreshold: {
    viewerHidden: true, // CBGM role VIEWER: hidden (add / update page; services/cbgm/cbgmRole.js)
    path: 'alerts/threshold',
    group: 'Alert Management',
    title: 'Update Threshold',
    subtitle: 'Change alert thresholds for a service',
    icon: 'bi-sliders',
    tables: ['config_service_threshold', 'config_service_threshold_history'],
  },
  updateSop: {
    viewerHidden: true, // CBGM role VIEWER: hidden (add / update page; services/cbgm/cbgmRole.js)
    path: 'alerts/sop',
    group: 'Alert Management',
    title: 'Update SOP ID',
    subtitle: 'Link alerts to their standard operating procedure',
    icon: 'bi-journal-text',
    tables: ['alert_criteria'],
  },
  blackout: {
    viewerHidden: true, // CBGM role VIEWER: hidden (add / update page; services/cbgm/cbgmRole.js)
    path: 'blackout/application',
    group: 'Blackout Management',
    title: 'Application Blackout',
    subtitle: 'Periods when an application must not be changed or alerted',
    icon: 'bi-moon-stars',
    tables: [],
  },
  addTier2Journey: {
    viewerHidden: true, // CBGM role VIEWER: hidden (add / update page; services/cbgm/cbgmRole.js)
    path: 'tier2-journey/add',
    group: 'Tier-2 Journey',
    userFlag: 'tier2_maker', // only Tier-2 Journey Makers (config.js MTJ_Tier2_Maker)
    title: 'Add Tier-2 Journey',
    subtitle: 'Request a Tier-2 customer journey for an application (added once approved)',
    icon: 'bi-plus-circle',
    tables: ['c2e_mtj_journey_app_request', 'c2e_mtj_journey_app', 'config_service_threshold'],
  },
  tier2Journey: {
    path: 'tier2-journey',
    group: 'Tier-2 Journey',
    title: 'Tier-2 Journey Management',
    subtitle: 'Tier-2 customer journeys and their applications',
    icon: 'bi-signpost-split',
    tables: ['c2e_mtj_journey_app'],
  },
  sreLead: {
    path: 'admin/sre-leads',
    group: 'Admin',
    adminOnly: true,
    title: 'Manage SRE Leads',
    subtitle: 'Assign the SRE lead for each application',
    icon: 'bi-person-badge',
    tables: ['cbgm_sre_lead_apps'],
  },
  alertConfig: {
    path: 'admin/alert-config',
    group: 'Admin',
    adminOnly: true, // CBGM admins only (view, add, edit)
    title: 'Alert Config',
    subtitle: 'Config sections, hosts and host groups for the alerts',
    icon: 'bi-hdd-network',
    tables: ['config_section_details', 'host', 'hostgroup', 'config_service_threshold'],
  },
  maintenanceWindow: { // VIEWER: read only (windows of their App Codes, no Edit / Cancel)
    path: 'blackout/maintenance-window',
    group: 'Blackout Management',
    title: 'Maintenance Window',
    subtitle: 'Planned maintenance windows per application',
    icon: 'bi-calendar-week',
    tables: ['maintenance_window'],
  },
  killSwitch: {
    path: 'admin/kill-switch', // was blackout/kill-switch (App.jsx sends the old address here)
    group: 'Admin',
    adminOnly: true, // CBGM admins only (cbgm_admin_users)
    title: 'App Kill Switch',
    subtitle: 'Switch an application feature off in an emergency',
    icon: 'bi-power',
    tables: ['maintenance_window', 'alert_criteria'],
  },
  myRequests: {
    viewerHidden: true, // CBGM role VIEWER: hidden (add / update page; services/cbgm/cbgmRole.js)
    path: 'my-requests',
    title: 'My Request',
    subtitle: 'Requests you have raised',
    icon: 'bi-send',
    tables: ['alert_onboard_request', 'cbgm_alert_request'],
  },
  myApprovals: {
    viewerHidden: true, // CBGM role VIEWER: hidden (add / update page; services/cbgm/cbgmRole.js)
    path: 'my-approvals',
    title: 'My Approval',
    subtitle: 'Requests waiting for your approval',
    icon: 'bi-check2-square',
    tables: ['alert_onboard_request', 'cbgm_alert_request'], // CBGM reviewers: config.js CBGMAlertReviewer
  },
  reports: {
    path: 'reports',
    title: 'Reports',
    subtitle: 'CBGM reports and exports',
    icon: 'bi-bar-chart-line',
    tables: [],
  },
};

export const cbgmUrl = (key) => `/CBGM/${CBGM_PAGES[key].path}`;

// Where the CBGM pages are shown: '/CBGM' in the CBGM module, '/SRE/cbgm' inside the SRE module (SRE menu > CBGM
// Alerts, App.jsx CbgmInSre). Links between CBGM pages use these so they stay in the module the user is in.
export const CbgmBaseContext = createContext('/CBGM');
export const useCbgmBase = () => useContext(CbgmBaseContext);
export const useCbgmUrl = () => {
  const base = useCbgmBase();
  return (key) => `${base}/${CBGM_PAGES[key].path}`;
};
