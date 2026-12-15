import { useCallback, useEffect, useMemo, useState } from 'react';
import { cbgmApi as api } from '../../api/client';
import DataTable from '../../components/DataTable';
import Tabs from '../../components/Tabs';
import { thresholdText } from './thresholdFormat';
import LongText from '../../components/LongText';
import { useToast } from '../../components/Toast';
import { useAuth } from '../../context/AuthContext';
import PersonCell from '../../components/PersonCell';
import ConfirmDialog from '../../components/ConfirmDialog';
import { typeText } from '../../utils';

const show = (v) => (v === null || v === undefined || v === '' ? '—' : v);
const fmt = (s) => {
  if (!s) return '—';
  const [d, t] = s.split(' ');
  const [y, m, day] = d.split('-');
  return `${day} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][+m - 1]} ${y}, ${t}`;
};
const person = (name, id) => (id ? (name && name !== id ? `${name} (${id})` : id) : '—');

// Status colours used by all three tabs
const BADGE = {
  open: 'text-bg-warning', queue: 'text-bg-warning', pending: 'text-bg-warning', 'partial completed': 'text-bg-info',
  approved: 'text-bg-success', done: 'text-bg-success',
  rejected: 'text-bg-danger', cancel: 'text-bg-secondary', cancelled: 'text-bg-secondary',
};
const Status = ({ value }) => <span className={`badge ${BADGE[String(value || '').trim().toLowerCase()] || 'text-bg-light border'}`}>{show(value)}</span>;

function OldNew({ oldValue, newValue, unit = '' }) {
  const o = show(oldValue);
  const n = show(newValue);
  const u = (v) => (v !== '—' && unit ? `${v}${unit}` : v);
  if (String(o) === String(n)) return <span className="text-body-secondary">{u(o)}</span>;
  return (
    <span className="text-nowrap">
      <span className="text-body-secondary">{u(o)}</span> <i className="bi bi-arrow-right mx-1" />
      <span className="fw-bold text-primary">{u(n)}</span>
    </span>
  );
}

const when = (key, label) => ({ key, label, filterValue: (r) => fmt(r[key]), render: (r) => <span className="text-nowrap">{fmt(r[key])}</span> });
const appCode = { key: 'app_code', label: 'App Code', filter: 'select', render: (r) => <span className="fw-semibold">{show(r.app_code)}</span> };
const wrap = (key, label) => ({ key, label, className: 'wrap-cell', render: (r) => <span className="text-break">{show(r[key])}</span> });

const snoc = (r) => (Number(r.snoc_flag) === 1 ? 'Yes' : 'No');
// SNOC alert: green tick = required, red cross = not required (the filter still lists Yes / No)
const snocIcon = (r) =>
  Number(r.snoc_flag) === 1
    ? <i className="bi bi-check-circle-fill text-success fs-5" title="SNOC alert required" aria-label="Yes" />
    : <i className="bi bi-x-circle-fill text-danger fs-5" title="No SNOC alert" aria-label="No" />;

const ONBOARDING = [
  appCode,
  wrap('service_name', 'Service Name'),
  { key: 'alert_type', label: 'Alert Type', filter: 'select', filterValue: (r) => typeText(r.alert_type), render: (r) => typeText(r.alert_type) },
  { key: 'alert_level', label: 'Alert Level', filter: 'select' },
  { key: 'consecutive_points', label: 'Consecutive Point', className: 'text-center', render: (r) => (Number(r.consecutive_points) === 0 ? '—' : show(r.consecutive_points)) }, // 0 = threshold not configured
  { key: 'operator', label: 'Operator', filter: 'select', className: 'text-center', filterValue: (r) => ((Number(r.consecutive_points) > 0) ? show(r.operator) : '—'), render: (r) => ((Number(r.consecutive_points) > 0) ? show(r.operator) : '—') }, // <= / >= (none when the threshold is not configured)
  { key: 'threshold', label: 'Threshold/Fail Rate', className: 'text-center', render: (r) => thresholdText(r.threshold, r.alert_type) }, // Fail Rate in %
  { key: 'snoc_flag', label: 'SNOC configured?', filter: 'select', className: 'text-center', filterValue: snoc, sortValue: snoc, render: snocIcon },
  { key: 'sre_status', label: 'SRE Lead Approval', filter: 'select', render: (r) => <Status value={r.sre_status} /> },
  { key: 'cbgm_status', label: 'CBGM Approval', filter: 'select', filterValue: (r) => show(r.cbgm_status), render: (r) => <Status value={r.cbgm_status} /> },
];

// "Threshold not configured" view: these columns are empty there, so they are left out (remarks show under +)
const NOT_CONFIGURED_HIDDEN = ['consecutive_points', 'operator', 'threshold', 'snoc_flag'];
const configured = (r) => Number(r.consecutive_points) > 0; // 0 = Configure Threshold was off

const ALERT_REQUESTS = [
  appCode,
  { key: 'alert_type', label: 'Alert Type', filter: 'select', filterValue: (r) => typeText(r.alert_type), render: (r) => typeText(r.alert_type) },
  { key: 'alert_level', label: 'Alert Level', filter: 'select' },
  wrap('criteria_uid', 'Criteria ID'),
  {
    key: 'action',
    label: 'Request',
    filter: 'select',
    filterValue: (r) => (r.action === 'disable' ? 'Disable' : 'Enable'),
    render: (r) => <span className={`badge ${r.action === 'disable' ? 'text-bg-danger' : 'text-bg-success'} bg-opacity-75`}>{r.action === 'disable' ? 'Disable' : 'Enable'}</span>,
  },
  {
    key: 'disable_date',
    label: 'Disable Date',
    sortValue: (r) => (r.action === 'disable' ? r.start_date : null),
    filterValue: (r) => fmt(r.action === 'disable' ? r.start_date : null),
    render: (r) => <span className="text-nowrap">{fmt(r.action === 'disable' ? r.start_date : null)}</span>,
  },
  {
    key: 'enable_date',
    label: 'Enable Date',
    sortValue: (r) => (r.action === 'disable' ? r.end_date : r.start_date),
    filterValue: (r) => fmt(r.action === 'disable' ? r.end_date : r.start_date),
    render: (r) => <span className="text-nowrap">{fmt(r.action === 'disable' ? r.end_date : r.start_date)}</span>,
  },
  { key: 'status', label: 'Status', filter: 'select', render: (r) => <Status value={r.status} /> },
  when('requested_time', 'Requested On'),
];

const THRESHOLD = [
  appCode,
  wrap('service_name', 'Service Name'),
  { key: 'alert_type', label: 'Alert Type', filter: 'select', filterValue: (r) => typeText(r.alert_type), render: (r) => show(typeText(r.alert_type)) },
  { key: 'alert_level', label: 'Alert Level', filter: 'select', render: (r) => show(r.alert_level) },
  { key: 'peak_hours', label: 'Hours Type', filter: 'select', render: (r) => show(r.peak_hours) },
  { key: 'low', label: 'Consecutive Point', sortable: false, filter: false, className: 'text-center', render: (r) => <OldNew oldValue={r.old_low} newValue={r.new_low} /> },
  { key: 'failure', label: 'Fail Rate %', sortable: false, filter: false, className: 'text-center', render: (r) => <OldNew oldValue={r.old_failure} newValue={r.new_failure} unit="%" /> },
  { key: 'high', label: 'Threshold Value', sortable: false, filter: false, className: 'text-center', render: (r) => <OldNew oldValue={r.old_high} newValue={r.new_high} /> },
  { key: 'approval_status', label: 'Approval Status', filter: 'select', render: (r) => <Status value={r.approval_status} /> },
  when('requested_time', 'Requested On'),
];

// Tier-2 Journey requests (c2e_mtj_journey_app_request): Open until the Approver approves / rejects
const TIER2_TYPES = { response_time: 'Response Time', throughput: 'Throughput', technical_error: 'Technical Fails', business_error: 'Business Fails' };
const TIER2 = [
  appCode,
  wrap('mtj_journey', 'MTJ Journey'),
  { key: 'health_id', label: 'Health Check ID', render: (r) => <span className="text-nowrap fw-semibold">{show(r.health_id)}</span> },
  wrap('service_name', 'Service Name'),
  { key: 'monitoring_type', label: 'Alert Type', filter: 'select', filterValue: (r) => TIER2_TYPES[r.monitoring_type] || r.monitoring_type, render: (r) => show(TIER2_TYPES[r.monitoring_type] || r.monitoring_type) },
  { key: 'approver_status', label: 'Approval Status', filter: 'select', render: (r) => <Status value={r.approver_status} /> },
  when('requested_time', 'Requested On'),
];

// Application Blackout requests (cbgm_app_blackout_request): Open until the SRE Lead approves (-> Maintenance Window) / rejects
const BLACKOUT = [
  appCode,
  when('start_date', 'Blackout Start (SGT)'),
  when('end_date', 'Blackout End (SGT)'),
  { key: 'reason', label: 'Reason', className: 'wrap-cell', render: (r) => <LongText text={r.reason} title="Reason for Blackout" /> },
  { key: 'approval_status', label: 'Approval Status', filter: 'select', render: (r) => <Status value={r.approval_status} /> },
  when('requested_time', 'Requested On'),
];

// Update SOP ID requests (cbgm_sop_id_request): Open until the SRE Lead approves (-> alert_criteria.SOP_ID) / rejects
const SOP = [
  appCode,
  wrap('service_name', 'Service Name'),
  { key: 'alert_type', label: 'Alert Type', filter: 'select', filterValue: (r) => typeText(r.alert_type), render: (r) => show(typeText(r.alert_type)) },
  { key: 'alert_level', label: 'Alert Level', filter: 'select', render: (r) => show(r.alert_level) },
  wrap('uid', 'Criteria ID'),
  { key: 'new_sop_id', label: 'SOP ID', filterValue: (r) => `${show(r.old_sop_id)} ${r.new_sop_id}`, render: (r) => <OldNew oldValue={r.old_sop_id} newValue={r.new_sop_id} /> },
  { key: 'approval_status', label: 'Approval Status', filter: 'select', render: (r) => <Status value={r.approval_status} /> },
  when('requested_time', 'Requested On'),
];

// Shown when a row's + is clicked
function Details({ items }) {
  return (
    <dl className="details-list">
      {items.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd className="text-break">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
const DETAILS = {
  // The SRE Lead, when they decided and (rejected) their remarks
  sop: (r) => [
    ['SRE Lead', <PersonCell id={r.sre_lead} name={r.sre_lead_name} />],
    ['SRE Lead Decision On', fmt(r.sre_time)],
    ...(String(r.approval_status || '').trim().toLowerCase() === 'rejected' ? [['Rejected Remarks', <LongText text={r.sre_lead_remarks} title="Rejected Remarks" />]] : []),
  ],
  // The SRE Lead, when they decided and (rejected) their remarks
  blackout: (r) => {
    const status = String(r.approval_status || '').trim().toLowerCase();
    return [
      ['SRE Lead', <PersonCell id={r.sre_lead} name={r.sre_lead_name} />],
      ['SRE Lead Decision On', fmt(r.sre_time)],
      ...(status === 'rejected' ? [['Rejected Remarks', <LongText text={r.sre_lead_remarks} title="Rejected Remarks" />]] : []),
      ...(status === 'approved' ? [['Maintenance Window', 'Added – see Blackout Management > Maintenance Window']] : []),
    ];
  },
  tier2: (r) => [
    ['Request Type', show(r.request_type || 'Add')],
    ...(r.request_type === 'Edit' ? [['Requested Status', Number(r.valid_id) === 0 ? 'Inactive' : 'Active']] : []),
    ['Kafka Name', show(r.kafka_name)],
    ['Journey Name', show(r.journey_name)],
    ['Approver', <PersonCell id={r.approver_1bank_id} name={r.approver_name} />],
    ['Approver Remarks', <LongText text={r.approver_remarks} title="Approver Remarks" />],
    ['Approver Decision On', fmt(r.approver_time)],
  ],
  // Order: request, SRE Lead step, CBGM step
  onboarding: (r) => [
    ['Index', show(r.index_name)],
    ['Requester Remarks', <LongText text={r.remarks} title="Requester Remarks" />],
    ['Requested On', fmt(r.requested_time)],
    ['SRE Lead', <PersonCell id={r.sre_lead} name={r.sre_lead_name} />],
    ['SRE Lead Remarks', <LongText text={r.sre_lead_remarks} title="SRE Lead Remarks" />],
    ['SRE Lead Decision On', fmt(r.sre_time)],
    ['CBGM Approver', person(r.cbgm_approver_name, r.cbgm_approver)],
    ['CBGM Remarks', <LongText text={r.cbgm_approver_remarks} title="CBGM Remarks" />],
    ['CBGM Decision On', fmt(r.cbgm_time)],
  ],
  // The SRE Lead (approved_by) and when they decided (approved_time holds the decision time for approve and reject)
  threshold: (r) => {
    const status = String(r.approval_status || '').trim().toLowerCase();
    const decided = status === 'approved' || status === 'rejected';
    return [
      ['SRE Lead', person(r.approver_name, r.approved_by)],
      ['SRE Lead Decision On', decided ? fmt(r.approved_time) : '—'],
      // a rejected change: what the SRE Lead wrote (config_service_threshold_history.approver_remarks)
      ...(status === 'rejected' ? [['Rejected Remarks', <LongText text={r.approver_remarks} title="Rejected Remarks" />]] : []),
    ];
  },
};

// Cancel: the requester's own request while it is still Open (routes/cbgm/myRequests.js POST /cancel has the same rules).
// Alert Onboarding is Open until the CBGM Team decides (waiting for the SRE Lead, or approved by them and waiting
// for the CBGM Team). Alert Enable/Disable: while in Queue, through the same cancel as the Request Status page
// (routes/cbgm/alertRequests.js: status 'Cancel', audit entry, no email).
const isOpen = (v) => !v || String(v).trim() === '' || String(v).trim().toLowerCase() === 'open';
const is = (v, x) => String(v || '').trim().toLowerCase() === x;
const CAN_CANCEL = {
  alertRequests: (r) => is(r.status, 'queue'),
  onboarding: (r) => isOpen(r.sre_status) || (is(r.sre_status, 'approved') && isOpen(r.cbgm_status)),
  threshold: (r) => is(r.approval_status, 'open'),
  blackout: (r) => is(r.approval_status, 'open'),
  sop: (r) => is(r.approval_status, 'open'),
  tier2: (r) => is(r.approver_status, 'open'),
};
// One line naming the request in the Cancel pop-up
const DESCRIBE = {
  alertRequests: (r) => `${show(r.app_code)} – ${show(r.criteria_uid)} (${r.action === 'disable' ? 'Disable' : 'Enable'})`,
  onboarding: (r) => `${show(r.app_code)} – ${show(r.service_name)} (${typeText(r.alert_type)} ${show(r.alert_level)})`,
  threshold: (r) => `${show(r.app_code)} – ${show(r.service_name)} (${typeText(r.alert_type)} ${show(r.alert_level)}, ${show(r.peak_hours)})`,
  blackout: (r) => `${show(r.app_code)} – ${fmt(r.start_date)} to ${fmt(r.end_date)} SGT`,
  sop: (r) => `${show(r.app_code)} – ${show(r.uid)} (SOP ID ${show(r.old_sop_id)} → ${show(r.new_sop_id)})`,
  tier2: (r) => `${show(r.app_code)} – ${show(r.health_id)} (${show(TIER2_TYPES[r.monitoring_type] || r.monitoring_type)})`,
};
// The request shown as a table in the Cancel pop-up: [[label, value], ...]
const arrow = (o, n, unit = '') => `${show(o)}${o != null && o !== '' ? unit : ''} → ${show(n)}${n != null && n !== '' ? unit : ''}`;
const CANCEL_ROWS = {
  alertRequests: (r) => [
    ['App Code', show(r.app_code)], ['Alert Type', typeText(r.alert_type)], ['Alert Level', show(r.alert_level)], ['Criteria ID', show(r.criteria_uid)],
    ['Request', r.action === 'disable' ? 'Disable' : 'Enable'],
    ...(r.action === 'disable' ? [['Alert Disable Date', fmt(r.start_date)], ['Alert Enable Date', fmt(r.end_date)]] : [['Alert Enable Date', fmt(r.start_date)]]),
    ['Status', show(r.status)], ['Requested On', fmt(r.requested_time)],
  ],
  onboarding: (r) => [
    ['App Code', show(r.app_code)], ['Index', show(r.index_name)], ['Service Name', show(r.service_name)],
    ['Alert Type', typeText(r.alert_type)], ['Alert Level', show(r.alert_level)],
    ['Waiting for', isOpen(r.sre_status) ? 'SRE Lead' : 'CBGM Team (approved by the SRE Lead)'],
    ['SRE Lead', person(r.sre_lead_name, r.sre_lead)], ['Requested On', fmt(r.requested_time)],
  ],
  threshold: (r) => [
    ['App Code', show(r.app_code)], ['Service Name', show(r.service_name)], ['Hours Type', show(r.peak_hours)],
    ['Alert Type', typeText(r.alert_type)], ['Alert Level', show(r.alert_level)],
    ['Consecutive Point', arrow(r.old_low, r.new_low)], ['Fail Rate %', arrow(r.old_failure, r.new_failure, '%')], ['Threshold Value', arrow(r.old_high, r.new_high)],
    ['SRE Lead', person(r.approver_name, r.approved_by)], ['Requested On', fmt(r.requested_time)],
  ],
  blackout: (r) => [
    ['App Code', show(r.app_code)], ['Blackout Start (SGT)', fmt(r.start_date)], ['Blackout End (SGT)', fmt(r.end_date)], ['Reason', show(r.reason)],
    ['SRE Lead', person(r.sre_lead_name, r.sre_lead)], ['Requested On', fmt(r.requested_time)],
  ],
  sop: (r) => [
    ['App Code', show(r.app_code)], ['Service Name', show(r.service_name)], ['Alert Type', typeText(r.alert_type)], ['Alert Level', show(r.alert_level)],
    ['Criteria ID', show(r.uid)], ['Current SOP ID', show(r.old_sop_id)], ['New SOP ID', show(r.new_sop_id)],
    ['SRE Lead', person(r.sre_lead_name, r.sre_lead)], ['Requested On', fmt(r.requested_time)],
  ],
  tier2: (r) => [
    ['Request Type', show(r.request_type || 'Add')], ['App Code', show(r.app_code)], ['MTJ Journey', show(r.mtj_journey)], ['Health Check ID', show(r.health_id)],
    ['Service Name', show(r.service_name)], ['Alert Type', show(TIER2_TYPES[r.monitoring_type] || r.monitoring_type)],
    ['Approver', person(r.approver_name, r.approver_1bank_id)], ['Requested On', fmt(r.requested_time)],
  ],
};

const TABS = [
  { key: 'onboarding', label: 'Alert Onboarding Request', icon: 'bi-plus-circle', columns: ONBOARDING, empty: 'You have no alert onboarding requests' },
  { key: 'alertRequests', label: 'Alert Enable/Disable Request', icon: 'bi-toggles', columns: ALERT_REQUESTS, empty: 'You have no alert enable/disable requests' },
  { key: 'threshold', label: 'Update Threshold Request', icon: 'bi-sliders', columns: THRESHOLD, empty: 'You have no threshold change requests' },
  { key: 'blackout', label: 'Application Blackout Request', icon: 'bi-moon-stars', columns: BLACKOUT, empty: 'You have no application blackout requests' },
  { key: 'sop', label: 'Update SOP ID Request', icon: 'bi-journal-text', columns: SOP, empty: 'You have no SOP ID change requests' },
  { key: 'tier2', label: 'Tier-2 Journey Request', icon: 'bi-signpost-split', columns: TIER2, empty: 'You have no Tier-2 Journey requests' },
];

/** CBGM My Request: everything the logged-in user has requested, one tab per request type. */
export default function MyRequestsPage() {
  const toast = useToast();
  const { user } = useAuth();
  // Tier-2 Journey Request tab: only for Tier-2 Makers (config.js MTJ_Tier2_Maker)
  const tabList = TABS.filter((t) => t.key !== 'tier2' || !!(user && user.tier2_maker)); // Tier-2 tab: Tier-2 Makers only
  const [data, setData] = useState({ onboarding: [], alertRequests: [], threshold: [], tier2: [], blackout: [], sop: [] });
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState('onboarding');
  // Alert Onboarding Request: All (default), with a threshold, or without one
  const [onboardView, setOnboardView] = useState('all');
  const [resetKey, setResetKey] = useState(0); // Refresh redraws the table: search, column filters, sort, page and + rows back to start
  const [cancelling, setCancelling] = useState(null); // { type, row } in the Cancel pop-up
  const [busy, setBusy] = useState(false);

  const cancelRequest = async () => {
    setBusy(true);
    try {
      if (cancelling.type === 'alertRequests') {
        await api.post(`/alert-requests/${cancelling.row.id}/cancel`); // as on the Request Status page (no email)
        toast('success', 'Request cancelled.');
      } else {
        await api.post('/my-requests/cancel', { type: cancelling.type, id: cancelling.row.id });
        toast('success', 'Request cancelled. A confirmation email has been sent.');
      }
      setCancelling(null);
      load();
    } catch (ex) {
      toast('danger', ex.message);
      setCancelling(null);
      load(); // e.g. it was approved in the meantime
    } finally {
      setBusy(false);
    }
  };
  // Last column: Cancel for an Open request (tabs that allow it)
  const cancelColumn = {
    key: 'cancel',
    label: '',
    sortable: false,
    filter: false,
    className: 'text-end text-nowrap',
    render: (r) => (CAN_CANCEL[tab] && CAN_CANCEL[tab](r) ? (
      <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => setCancelling({ type: tab, row: r })} aria-label={`Cancel request ${DESCRIBE[tab](r)}`}>
        <i className="bi bi-x-circle me-1" />Cancel
      </button>
    ) : null),
  };

  const load = useCallback(() => {
    setLoading(true);
    return api.get('/my-requests').then((d) => setData({ tier2: [], blackout: [], sop: [], ...d })).catch((e) => toast('danger', e.message)).finally(() => setLoading(false));
  }, [toast]);
  useEffect(() => { load(); }, [load]);

  // Refresh: the page as it first opened (All, no search / filters), then reload
  const refresh = () => {
    setOnboardView('all');
    setResetKey((n) => n + 1);
    load();
  };

  const current = TABS.find((t) => t.key === tab);
  const notConfiguredView = tab === 'onboarding' && onboardView === 'notConfigured';
  const rows = useMemo(
    () =>
      tab !== 'onboarding' || onboardView === 'all'
        ? data[tab]
        : data.onboarding.filter((r) => (onboardView === 'configured' ? configured(r) : !configured(r))),
    [data, tab, onboardView]
  );
  return (
    <>
    <div className="card">
      <Tabs tabs={tabList.map((t) => ({ key: t.key, label: t.label, icon: t.icon, count: data[t.key].length }))} active={tab} onChange={setTab} />
      <DataTable
        key={`${tab}-${onboardView}-${resetKey}`}
        columns={[
          ...(notConfiguredView ? current.columns.filter((c) => !NOT_CONFIGURED_HIDDEN.includes(c.key)) : current.columns),
          ...(CAN_CANCEL[tab] ? [cancelColumn] : []),
        ]}
        rows={rows}
        expandAll={notConfiguredView}
        loading={loading}
        initialSort={{ key: 'requested_time', dir: 'desc' }}
        emptyText={
          tab === 'onboarding' && onboardView !== 'all'
            ? `You have no alert onboarding requests ${notConfiguredView ? 'without' : 'with'} a threshold`
            : current.empty
        }
        renderDetails={DETAILS[tab] ? (r) => <Details items={DETAILS[tab](r)} /> : undefined}
        toolbar={
          <>
            {tab === 'onboarding' && (
              <select
                className="form-select form-select-sm w-auto"
                aria-label="Show requests with or without a threshold"
                value={onboardView}
                onChange={(e) => setOnboardView(e.target.value)}
              >
                <option value="all">All ({data.onboarding.length})</option>
                <option value="configured">Threshold configured ({data.onboarding.filter(configured).length})</option>
                <option value="notConfigured">Threshold not configured ({data.onboarding.filter((r) => !configured(r)).length})</option>
              </select>
            )}
            <button type="button" className="btn btn-sm btn-outline-secondary text-nowrap" onClick={refresh} disabled={loading}>
              <i className="bi bi-arrow-clockwise me-1" />Refresh
            </button>
          </>
        }
      />
    </div>

    {/* Cancel an Open request: it leaves the approver's My Approval; the requester gets an email */}
    <ConfirmDialog
      show={!!cancelling}
      danger
      title="Cancel request?"
      confirmLabel="Yes, cancel request"
      cancelLabel="No"
      busy={busy}
      onConfirm={cancelRequest}
      onClose={() => setCancelling(null)}
    >
      {cancelling && (
        <>
          <p className="mb-2">Cancel this <strong>{TABS.find((t) => t.key === cancelling.type).label}</strong>?</p>
          <div className="table-responsive">
            <table className="table table-bordered table-sm align-middle mb-3 review-table">
              <tbody>
                {CANCEL_ROWS[cancelling.type](cancelling.row).map(([label, value]) => (
                  <tr key={label}>
                    <th className="text-nowrap bg-body-tertiary" style={{ width: '35%' }}>{label}</th>
                    <td className="text-break">{value}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="small text-body-secondary mb-0">
            {cancelling.type === 'alertRequests' ? 'The alert will not be enabled or disabled, and the request cannot be reopened.' : "It is removed from the approver's My Approval and cannot be reopened."}
          </p>
        </>
      )}
    </ConfirmDialog>
    </>
  );
}
