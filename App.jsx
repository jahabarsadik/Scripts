import { useEffect, useRef } from 'react';
import { Navigate, Outlet, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { ModuleContext, useAuth } from './context/AuthContext';
import { log } from './logger';
import { MODULES } from './modules';
import Layout from './components/Layout';
// Pages shared by both modules
import LoginPage from './pages/common/LoginPage';
import ModuleChooserPage from './pages/common/ModuleChooserPage';
import AccessDeniedPage from './pages/common/AccessDeniedPage';
import ErrorPage from './pages/common/ErrorPage';
import SsoCallbackPage from './pages/common/SsoCallbackPage';
import ComingSoonPage from './pages/common/ComingSoonPage';
import { useModuleStatus, isModuleEnabled } from './moduleStatus';
// SRE pages
import SreHomePage from './pages/sre/SreHomePage';
import SrePage from './pages/sre/SrePage';
import { SRE_PAGES, sreUrl } from './pages/sre/srePages';
import CreateTicketForm from './pages/sre/CreateTicketForm';
import ViewTicketForm from './pages/sre/ViewTicketForm';
import ActionItemsListPage from './pages/sre/ActionItemsListPage';
import IncidentReportsPage from './pages/sre/IncidentReportsPage';
import ServiceAvailabilityPage from './pages/sre/ServiceAvailabilityPage';
import AdrNewSchedulePage from './pages/sre/AdrNewSchedulePage';
import AdrCalendarPage from './pages/sre/AdrCalendarPage';
import AdrFreezeDatesPage from './pages/sre/AdrFreezeDatesPage';
import AdrReviewPage from './pages/sre/AdrReviewPage';
import AdrReportsPage from './pages/sre/AdrReportsPage';
import AdrMyRequestPage from './pages/sre/AdrMyRequestPage';
import AdrRepeatSchedulePage from './pages/sre/AdrRepeatSchedulePage';
import IncidentMetricsPage from './pages/sre/IncidentMetricsPage';
import MttdMttrPage from './pages/sre/MttdMttrPage';
import Sl4MetricsPage from './pages/sre/Sl4MetricsPage';
import P99OnboardedPage from './pages/sre/P99OnboardedPage';
import P99WeeklyPage from './pages/sre/P99WeeklyPage';
import ChangeMetricsOverviewPage from './pages/sre/ChangeMetricsOverviewPage';
import FailedChangePage from './pages/sre/FailedChangePage';
import CapacityOverviewPage from './pages/sre/CapacityOverviewPage';
import CapacityReviewPage from './pages/sre/CapacityReviewPage';
import InfraHealthStatusPage from './pages/sre/InfraHealthStatusPage';
import SreUserManagementPage from './pages/sre/SreUserManagementPage';
import SreIncidentMastersPage from './pages/sre/SreIncidentMastersPage';

// SRE menu pages that have their own content (others show the "coming soon" card)
const SRE_CONTENT = {
  createTicket: CreateTicketForm,
  viewTicket: ViewTicketForm,
  allActionItems: () => <ActionItemsListPage scope="all" />, // every action item, read-only
  myActionItems: ActionItemsListPage, // scope "mine": assigned to me, Edit = Action Item Update only
  incidentReports: IncidentReportsPage, // filters -> tickets, Excel with action items
  p99Availability: ServiceAvailabilityPage, // SRE Metrics > P99: es_daily_records
  adrNewSchedule: AdrNewSchedulePage, // ADR: c2e_change_adr_project
  adrCalendar: AdrCalendarPage, // ADR: month view
  adrFreezeDates: AdrFreezeDatesPage, // ADR: c2e_change_adr_freeze_dates
  capacityOverview: CapacityOverviewPage, // Infra Ops > Capacity Review Overview (Input/ JSON files)
  infraHealthStatus: InfraHealthStatusPage, // Infra Ops > Infra Health Status: goes to config.js infraHealthStatusUrl
  capacityReview: CapacityReviewPage, // Infra Ops > Capacity Review Daily/Weekly (c2e_infra_metrics_*)
  failedChange: FailedChangePage, // SRE Metrics > Change Metrics > Failed Change (ce_failed_changes)
  changeOverview: ChangeMetricsOverviewPage, // SRE Metrics > Change Metrics > Overview (c2e_sre_change_metrics)
  p99Weekly: P99WeeklyPage, // P99 Service Metrics > Weekly P99 Dashboard (es_weekly_records)
  p99Onboard: P99OnboardedPage, // P99 Service Metrics > Onboarded P99 Services (es_appcode_servicename)
  sl4Metrics: Sl4MetricsPage, // SRE Metrics > Incident Metrics > SL4 (ce_sre_incident_metrics)
  mttdMttr: MttdMttrPage, // SRE Metrics > Incident Metrics > MTTD & MTTR Metrics
  sl13Metrics: IncidentMetricsPage, // SRE Metrics > Incident Metrics > SL1-3 (tables + bar charts)
  adrRepeatSchedule: AdrRepeatSchedulePage, // ADR: Rejected / Approved for Tech Cutover ADRs to repeat
  adrMyRequest: AdrMyRequestPage, // ADR: the requester changes their own schedules
  adrReports: AdrReportsPage, // ADR: Excel report (projects + action items)
  adrReview: AdrReviewPage, // ADR: review fields + action items (c2e_change_adr_project / c2e_change_adr_items)
  createUser: () => <Navigate to={`${sreUrl('userManagement')}?new=1`} replace />, // old address: User Management opens the Create User pop-up
  userManagement: SreUserManagementPage, // Admin: role and Active / Inactive (admins only)
  incidentMasters: SreIncidentMastersPage, // Admin > Incident Management: Platform Owner, Business Journey Impacted (admins only)
};
// CBGM pages
import CbgmHomePage from './pages/cbgm/CbgmHomePage';
import CbgmPage from './pages/cbgm/CbgmPage';
import UserManagementPage from './pages/cbgm/UserManagementPage';
import { CBGM_PAGES, CbgmBaseContext, useCbgmBase } from './pages/cbgm/cbgmPages';
import { CBGM_IN_SRE } from './components/navConfig';
import AlertRequestForm from './pages/cbgm/AlertRequestForm';
import OnboardAlertsForm from './pages/cbgm/OnboardAlertsForm';
import OnboardStatusPage from './pages/cbgm/OnboardStatusPage';
import Tier2JourneyPage from './pages/cbgm/Tier2JourneyPage';
import AddTier2JourneyPage from './pages/cbgm/AddTier2JourneyPage';
import AlertRequestStatusPage from './pages/cbgm/AlertRequestStatusPage';
import BlackoutForm from './pages/cbgm/BlackoutForm';
import MaintenanceWindowPage from './pages/cbgm/MaintenanceWindowPage';
import ThresholdForm from './pages/cbgm/ThresholdForm';
import SopForm from './pages/cbgm/SopForm';
import KillSwitchPage from './pages/cbgm/KillSwitchPage';
import SreLeadsPage from './pages/cbgm/SreLeadsPage';
import MyApprovalsPage from './pages/cbgm/MyApprovalsPage';
import MyRequestsPage from './pages/cbgm/MyRequestsPage';
import ReportsPage from './pages/cbgm/ReportsPage';
import AlertConfigPage from './pages/cbgm/AlertConfigPage';

// CBGM menu pages that have their own content (others show the placeholder card)
const CBGM_CONTENT = {
  onboardAlerts: OnboardAlertsForm,
  onboardStatus: OnboardStatusPage, // Alert Management > View Alert Onboarded Status
  addTier2Journey: AddTier2JourneyPage, // admins only (RequireAdmin from cbgmPages adminOnly)
  tier2Journey: Tier2JourneyPage,
  alertRequests: AlertRequestForm,
  alertRequestStatus: AlertRequestStatusPage,
  blackout: BlackoutForm,
  maintenanceWindow: MaintenanceWindowPage,
  updateThreshold: ThresholdForm,
  updateSop: SopForm,
  killSwitch: KillSwitchPage,
  sreLead: SreLeadsPage,
  myApprovals: MyApprovalsPage,
  myRequests: MyRequestsPage,
  reports: ReportsPage,
  alertConfig: AlertConfigPage, // Admin > Alert Config (admins only)
};

const Spinner = () => (
  <div className="min-vh-100 d-flex align-items-center justify-content-center"><div className="spinner-border text-brand" /></div>
);

/**
 * Guards a module: needs an LDAP session (else that module's login page), then the user
 * must be registered in the module's own table (else an access-denied page).
 */
function RequireModule({ module, children }) {
  const mod = MODULES[module];
  const { token, profiles, loadProfile } = useAuth();
  const location = useLocation();
  const profile = profiles[module];

  useEffect(() => {
    if (token && !profile) loadProfile(module);
  }, [token, profile, module, loadProfile]);

  // The last check failed with a server error (the error page was shown): retry once when the module is opened again
  useEffect(() => {
    if (token && profile?.status === 'error') loadProfile(module);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!token) return <Navigate to={`${mod.path}/login`} replace state={{ from: location.pathname + location.search }} />;
  if (!profile || profile.status === 'loading' || profile.status === 'error') return <Spinner />;
  if (profile.status === 'denied') return <AccessDeniedPage module={mod} message={profile.message} />;
  return <ModuleContext.Provider value={{ module: mod, user: profile.user }}>{children}</ModuleContext.Provider>;
}

/** Module switched off in config.js (SRE_Module / CBGM_Module = false): "Coming soon" instead of its login and pages */
function ModuleGate({ module, children }) {
  const status = useModuleStatus();
  if (!status) return <Spinner />;
  return isModuleEnabled(status, module) ? children : <ComingSoonPage module={MODULES[module]} />;
}

function RequireAdmin({ children }) {
  const { user, module } = useAuth();
  const cbgmBase = useCbgmBase(); // CBGM pages: '/CBGM', or '/SRE/cbgm' inside the SRE module
  return user.is_admin ? children : <Navigate to={module.key === 'cbgm' ? cbgmBase : module.path} replace />;
}

/**
 * CBGM pages inside the SRE module (/SRE/cbgm/..., SRE menu > CBGM Alerts / Admin > CBGM Admin): the SRE layout and
 * menu stay; the page gets the user's CBGM profile (active in the CBGM user table, CBGM admin or not) and links between
 * CBGM pages stay under /SRE/cbgm. CBGM_Module off or not a CBGM user: a message instead.
 */
function CbgmInSre() {
  const { token, profiles, loadProfile } = useAuth();
  const status = useModuleStatus();
  const on = !!status && isModuleEnabled(status, 'cbgm');
  const profile = profiles.cbgm;
  useEffect(() => {
    if (token && on && (!profile || profile.status === 'error')) loadProfile('cbgm');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, on, profile && profile.status]);
  if (!status) return <Spinner />;
  if (!on) return <ErrorPage status={403} message={`${MODULES.cbgm.name} is coming soon.`} embedded />;
  if (!profile || profile.status === 'loading' || profile.status === 'error') return <Spinner />;
  if (profile.status === 'denied') return <ErrorPage status={403} message={profile.message || 'You do not have access to CBGM Alerts.'} embedded />;
  return (
    <ModuleContext.Provider value={{ module: MODULES.cbgm, user: profile.user }}>
      <CbgmBaseContext.Provider value={CBGM_IN_SRE}>
        <Outlet />
      </CbgmBaseContext.Provider>
    </ModuleContext.Provider>
  );
}

// One route per CBGM page (pages/cbgm/cbgmPages.js) + CBGM User Management; used by /CBGM and /SRE/cbgm
const cbgmRoutes = (notFound) => [
  <Route key="index" index element={<CbgmHomePage />} />,
  ...Object.entries(CBGM_PAGES).map(([key, p]) => {
    const Content = CBGM_CONTENT[key];
    const page = <CbgmPage page={key}>{Content && <Content />}</CbgmPage>;
    const flagged = p.userFlag ? <RequireFlag flag={p.userFlag}>{page}</RequireFlag> : page;
    const guarded = p.viewerHidden ? <NotViewer>{flagged}</NotViewer> : flagged;
    return <Route key={key} path={p.path} element={p.adminOnly ? <RequireAdmin>{guarded}</RequireAdmin> : guarded} />;
  }),
  <Route key="users" path="admin/users" element={<RequireAdmin><UserManagementPage /></RequireAdmin>} />,
  // App Kill Switch moved under Admin: the old address still works
  <Route key="killSwitchOld" path="blackout/kill-switch" element={<Navigate to="../admin/kill-switch" replace />} />,
  <Route key="404" path="*" element={<ErrorPage status={404} message={notFound} embedded />} />,
];

/** CBGM add / update pages, My Request and My Approval: not for the CBGM role VIEWER (view only) */
function NotViewer({ children }) {
  const { user } = useAuth();
  return user.cbgm_role === 'VIEWER'
    ? <ErrorPage status={403} message="Your CBGM role (VIEWER) can only view. Contact CBGM Support Team for access." embedded />
    : children;
}

/** Pages only for users with a flag (srePages userFlag, e.g. adr_change_admin): others see a "no access" message */
function RequireFlag({ flag, children }) {
  const { user } = useAuth();
  return user[flag] ? children : <ErrorPage status={403} message="You do not have access to this page." embedded />;
}

// Browser tab title per module: /CBGM/... -> "CBGM Portal", everything else -> "SRE Portal"
function useModuleTitle() {
  const { pathname } = useLocation();
  const isCbgm = pathname.toLowerCase().startsWith('/cbgm');
  useEffect(() => {
    document.title = isCbgm ? MODULES.cbgm.name : MODULES.sre.name;
  }, [isCbgm]);
}

// When an API request fails with a 4xx/5xx (see reportError in api/client.js), open the error page
function useApiErrorPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const here = useRef('');
  here.current = location.pathname + location.search;

  useEffect(() => {
    const onError = (e) => {
      if (here.current.startsWith('/error')) return;
      navigate('/error', { state: { ...e.detail, from: here.current } });
    };
    window.addEventListener('api:error', onError);
    return () => window.removeEventListener('api:error', onError);
  }, [navigate]);
}

// Each page the user opens goes to logs/frontend-access-YYYYMMDD.log
function usePageLog() {
  const { pathname, search } = useLocation();
  useEffect(() => {
    log.info(`Opened ${pathname}${search}`);
  }, [pathname, search]);
}

export default function App() {
  useModuleTitle();
  usePageLog();
  useApiErrorPage();
  return (
    <Routes>
      <Route path="/" element={<ModuleChooserPage />} />

      {/* /SRE – pages in pages/sre/ (SRE tables to be added later) */}
      <Route path="/SRE/login" element={<ModuleGate module="sre"><LoginPage module="sre" /></ModuleGate>} />
      <Route path="/SRE" element={<ModuleGate module="sre"><RequireModule module="sre"><Layout /></RequireModule></ModuleGate>}>
        <Route index element={<SreHomePage />} />
        {/* One route per SRE menu page (see pages/sre/srePages.js) */}
        {Object.entries(SRE_PAGES).map(([key, p]) => {
          const Content = SRE_CONTENT[key];
          const page = <SrePage page={key}>{Content && <Content />}</SrePage>;
          const guarded = p.userFlag ? <RequireFlag flag={p.userFlag}>{page}</RequireFlag> : page;
          return <Route key={key} path={p.path} element={p.adminOnly ? <RequireAdmin>{guarded}</RequireAdmin> : guarded} />;
        })}
        {/* CBGM Alerts inside SRE (SRE menu stays): /SRE/cbgm/... */}
        <Route path="cbgm" element={<CbgmInSre />}>{cbgmRoutes('This CBGM page does not exist.')}</Route>
        <Route path="*" element={<ErrorPage status={404} message="This SRE page does not exist." embedded />} />
      </Route>

      {/* /CBGM – pages in pages/cbgm/, second-level check in `user` */}
      <Route path="/CBGM/login" element={<ModuleGate module="cbgm"><LoginPage module="cbgm" /></ModuleGate>} />
      <Route path="/CBGM" element={<ModuleGate module="cbgm"><RequireModule module="cbgm"><Layout /></RequireModule></ModuleGate>}>
        {/* One route per CBGM menu page (see pages/cbgm/cbgmPages.js) */}
        {cbgmRoutes('This CBGM page does not exist.')}
      </Route>

      {/* Single sign-on comes back here after its login (config.js sso.REDIRECT_URI) */}
      <Route path="/sso/callback" element={<SsoCallbackPage />} />

      {/* Separate page for failed requests (4xx / 5xx) */}
      <Route path="/error" element={<ErrorPage />} />

      {/* Old links from before the split */}
      <Route path="/login" element={<Navigate to="/SRE/login" replace />} />
      <Route path="*" element={<ErrorPage status={404} message="The page you are looking for does not exist." />} />
    </Routes>
  );
}
