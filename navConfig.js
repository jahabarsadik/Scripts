import { CBGM_PAGES, cbgmUrl } from '../pages/cbgm/cbgmPages';
import { SRE_PAGES, sreUrl } from '../pages/sre/srePages';

// Menu definition, shown in the red left menu (components/SideNav.jsx). Items with `columns` open as a group.
// `icon` on a top-level menu = its icon in the left menu (Bootstrap Icons name).
// `resources` renders as a second row under the columns; `feature` is the promo card on the right.
// SRE top menu, in the agreed order. Pages are defined in pages/sre/srePages.js.
const srePage = (key, label) => ({ key, label: label || SRE_PAGES[key].menuLabel || SRE_PAGES[key].title, to: sreUrl(key), icon: SRE_PAGES[key].icon, adminOnly: SRE_PAGES[key].adminOnly, userFlag: SRE_PAGES[key].userFlag });

// A CBGM page (link into /CBGM)
const page = (key, label) => ({ key, label: label || CBGM_PAGES[key].title, to: cbgmUrl(key), icon: CBGM_PAGES[key].icon, adminOnly: CBGM_PAGES[key].adminOnly, userFlag: CBGM_PAGES[key].userFlag, viewerHidden: CBGM_PAGES[key].viewerHidden });
// The same CBGM page offered from the SRE menu: CBGM-admin pages (e.g. App Kill Switch) need a CBGM admin, not an SRE admin
// CBGM pages inside the SRE module: /SRE/cbgm/<page>, shown with the SRE menu (App.jsx CbgmInSre)
export const CBGM_IN_SRE = '/SRE/cbgm';
// cbgmFlag: a flag of the user's CBGM profile (e.g. tier2_maker), not of the SRE user
const cbgmInSre = (key, label) => ({ ...page(key, label), to: `${CBGM_IN_SRE}/${CBGM_PAGES[key].path}`, adminOnly: false, cbgmAdminOnly: !!CBGM_PAGES[key].adminOnly,
  userFlag: undefined, cbgmFlag: CBGM_PAGES[key].userFlag });

const SRE_MENUS = [
  { key: 'dashboard', icon: 'bi-speedometer2', label: 'Overview', to: '/SRE' },
  {
    key: 'incidents',
    icon: 'bi-exclamation-triangle', // left menu icon
    label: 'Incident Management',
    match: '/SRE/incidents',
    columns: [
      // View/Modify Ticket opens from the header search; Create Ticket only for roles that may create (perm)
      { title: 'Tickets', items: [{ ...srePage('createTicket'), perm: 'ticketCreate' }] },
      { title: 'Action Items', items: [srePage('allActionItems'), srePage('myActionItems')] },
      { title: 'Reports', items: [srePage('incidentReports')] },
    ],
  },
  {
    // CBGM Alerts: the CBGM pages shown inside the SRE module (/SRE/cbgm/..., SRE menu kept; App.jsx CbgmInSre). Shown
    // only when the login 1bank ID is an active user in the CBGM `user` table and CBGM_Module is on. The pages show
    // only the user's App Codes (APPLICATION column); CBGM-admin pages (App Kill Switch) need a CBGM admin.
    key: 'cbgmAlert',
    icon: 'bi-bell', // left menu icon
    label: 'CBGM Alerts',
    match: '/SRE/cbgm',
    notMatch: '/SRE/cbgm/admin', // CBGM admin pages belong to Admin
    requiresModule: 'cbgm',
    columns: [
      { title: 'CBGM Alerts', items: [{ key: 'cbgmOverview', label: 'Overview', icon: 'bi-speedometer2', to: CBGM_IN_SRE }] },
      {
        title: 'Alert Management',
        items: [
          cbgmInSre('onboardAlerts'),
          cbgmInSre('onboardStatus'),
          cbgmInSre('alertRequests'),
          { ...cbgmInSre('alertRequestStatus', 'Request Status'), sub: true },
          cbgmInSre('updateThreshold'),
          cbgmInSre('updateSop'),
        ],
      },
      { title: 'Blackout Management', items: [cbgmInSre('blackout'), cbgmInSre('maintenanceWindow')] },
      // Add: Tier-2 Makers only (cbgmFlag tier2_maker); Tier-2 Journey Management: everyone (view)
      { title: 'Tier-2 Journey', items: [cbgmInSre('addTier2Journey'), cbgmInSre('tier2Journey')] },
      { title: 'Requests & Reports', items: [cbgmInSre('myRequests'), cbgmInSre('myApprovals'), cbgmInSre('reports')] },
    ],
  },
  {
    key: 'metrics',
    icon: 'bi-graph-up', // left menu icon
    label: 'SRE Metrics',
    match: '/SRE/metrics',
    columns: [
      { title: 'P99 Service Metrics', items: [srePage('p99Availability'), srePage('p99Weekly'), srePage('p99Onboard')] },
      { title: 'Incident Metrics', items: [srePage('sl13Metrics'), srePage('sl4Metrics'), srePage('mttdMttr')] },
      { title: 'Change Metrics', items: [srePage('changeOverview'), srePage('failedChange')] },
    ],
  },
  {
    key: 'adr',
    icon: 'bi-calendar-check', // left menu icon
    label: 'ADR',
    match: '/SRE/adr',
    columns: [
      { title: 'Scheduling', items: [srePage('adrNewSchedule'), srePage('adrMyRequest'), srePage('adrRepeatSchedule')] },
      { title: 'Calendar & Review', items: [srePage('adrCalendar'), srePage('adrReview'), srePage('adrFreezeDates')] },
      { title: 'Reports', items: [srePage('adrReports')] },
    ],
  },
  {
    key: 'infra',
    icon: 'bi-hdd-stack', // left menu icon
    label: 'Infra Ops',
    match: '/SRE/infra',
    columns: [
      { title: 'Capacity', items: [srePage('capacityOverview'), srePage('capacityReview')] },
      { title: 'Health', items: [srePage('infraHealthStatus')] }, // opens the site in config.js (infraHealthStatusUrl)
    ],
  },
  {
    // Admin: SRE Admin for SRE admins, CBGM Admin for CBGM admins (the menu shows when either applies)
    key: 'admin',
    icon: 'bi-gear', // left menu icon
    label: 'Admin',
    match: ['/SRE/admin', '/SRE/cbgm/admin'],
    anyAdmin: true,
    columns: [
      { title: 'SRE Admin', items: [srePage('userManagement'), srePage('incidentMasters')] },
      {
        title: 'CBGM Admin',
        items: [
          { key: 'cbgmUsers', label: 'User Management', icon: 'bi-people', to: `${CBGM_IN_SRE}/admin/users`, cbgmAdminOnly: true },
          cbgmInSre('sreLead'),
          cbgmInSre('alertConfig'),
          cbgmInSre('killSwitch'), // App Kill Switch: CBGM admins only
        ],
      },
    ],
  },
];

// CBGM top menu, in the agreed order. Pages are defined in pages/cbgm/cbgmPages.js.

const CBGM_MENUS = [
  { key: 'dashboard', icon: 'bi-speedometer2', label: 'Overview', to: '/CBGM' },
  {
    key: 'alerts',
    icon: 'bi-bell', // left menu icon
    label: 'Alert Management',
    match: '/CBGM/alerts',
    columns: [
      { title: 'Onboarding', items: [page('onboardAlerts'), page('onboardStatus')] },
      {
        title: 'Enable / Disable',
        items: [
          page('alertRequests'),
          { ...page('alertRequestStatus', 'Request Status'), sub: true }, // under Enable/Disable Requests
        ],
      },
      { title: 'Configuration', items: [page('updateThreshold'), page('updateSop')] },
    ],
    feature: {
      title: 'Need a new alert?',
      text: 'Submit an onboarding request; it goes to the SRE lead and CBGM approver.',
      to: cbgmUrl('onboardAlerts'),
      icon: 'bi-bell',
      cta: 'Onboard new alert',
    },
  },
  {
    key: 'blackout',
    icon: 'bi-moon-stars', // left menu icon
    label: 'Blackout Management',
    match: '/CBGM/blackout',
    columns: [
      { title: 'Blackout Management', items: [page('blackout'), page('maintenanceWindow')] },
    ],
    feature: {
      title: 'Planned maintenance coming up?',
      text: 'Register the window so alerts for the application are handled correctly.',
      to: cbgmUrl('maintenanceWindow'),
      icon: 'bi-calendar-week',
      cta: 'Add maintenance window',
    },
  },
  {
    key: 'tier2',
    icon: 'bi-signpost-split', // left menu icon
    label: 'Tier-2 Journey',
    match: '/CBGM/tier2-journey',
    columns: [{ title: 'Tier-2 Journey', items: [page('addTier2Journey'), page('tier2Journey')] }], // Add: Tier-2 Makers only (config.js MTJ_Tier2_Maker)
  },
  { ...page('reports'), match: '/CBGM/reports' },
  // Also in the user menu (top right)
  { ...page('myRequests'), match: '/CBGM/my-requests' },
  { ...page('myApprovals'), match: '/CBGM/my-approvals' },
  // Admin at the bottom of the left menu
  {
    key: 'admin',
    icon: 'bi-gear', // left menu icon
    label: 'Admin',
    match: '/CBGM/admin',
    adminOnly: true,
    columns: [
      {
        title: 'Admin',
        items: [
          { label: 'User Management', icon: 'bi-people', to: '/CBGM/admin/users' },
          page('sreLead'),
          page('alertConfig'),
          page('killSwitch'), // App Kill Switch: CBGM admins only
        ],
      },
    ],
  },
];

// Extra links in the user menu (top right), above "Switch to …" and "Log out"
export const USER_MENU_LINKS = {
  sre: [],
  cbgm: [page('myRequests'), page('myApprovals')],
};

// Menus per module (keyed like MODULES in ../modules.js)
export const NAV_MENUS = { sre: SRE_MENUS, cbgm: CBGM_MENUS };
