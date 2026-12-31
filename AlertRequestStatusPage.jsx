import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { cbgmApi as api } from '../../api/client';
import DataTable from '../../components/DataTable';
import Tabs from '../../components/Tabs';
import Offcanvas from '../../components/Offcanvas';
import ConfirmDialog from '../../components/ConfirmDialog';
import { useToast } from '../../components/Toast';
import AlertDateFields, { enableOutOfRange } from './AlertDateFields';
import { useCbgmUrl } from './cbgmPages';
import { useAuth } from '../../context/AuthContext';
import PersonCell from '../../components/PersonCell';
import { typeText } from '../../utils';

// cbgm_alert_request.update_status -> tab
const TABS = [
  { key: 'progress', label: 'In-Progress', icon: 'bi-hourglass-split', statuses: ['queue', 'partial completed'] },
  { key: 'completed', label: 'Completed', icon: 'bi-check-circle', statuses: ['done'] },
  { key: 'cancelled', label: 'Cancelled', icon: 'bi-x-circle', statuses: ['cancel'] },
];
const statusKey = (r) => String(r.status || '').trim().toLowerCase();
const isQueued = (r) => statusKey(r) === 'queue';

const STATUS_BADGE = { queue: 'text-bg-warning', 'partial completed': 'text-bg-info', done: 'text-bg-success', cancel: 'text-bg-secondary' };
const show = (v) => v || '—';
const fmt = (s) => {
  if (!s) return '—';
  const [d, t] = s.split(' ');
  const [y, m, day] = d.split('-');
  return `${day} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][+m - 1]} ${y}, ${t}`;
};

// Disable request: start = Disable Date, end = Enable Date. Enable request: start = Enable Date.
// "Jahabar Sadik (jahabarsadik)"; just the 1bank ID when there is no name
const requestedBy = (r) => (r.requester_name && r.requester_name !== r.request_by ? `${r.requester_name} (${r.request_by})` : show(r.request_by));
const disableDateOf = (r) => (r.action === 'disable' ? r.start_date : null);
const enableDateOf = (r) => (r.action === 'disable' ? r.end_date : r.start_date);

/**
 * CBGM Alert Enable/Disable Request Status: cbgm_alert_request rows for the user's App Codes
 * (user.APPLICATION), raised by anyone, in three tabs. The user's own requests still in Queue
 * can be edited (side panel) or cancelled.
 */
export default function AlertRequestStatusPage() {
  const { user } = useAuth(); // CBGM profile (also under SRE > CBGM Alerts)
  const cbgmUrl = useCbgmUrl(); // CBGM page links (in /CBGM or /SRE/cbgm)
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState('progress');
  const toast = useToast();
  const [editing, setEditing] = useState(null); // { request, values: { disableDate, enableDate } }
  const [errors, setErrors] = useState({});
  const [cancelling, setCancelling] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    setLoading(true);
    return api.get('/alert-requests/mine').then(setRows).catch((e) => toast('danger', e.message)).finally(() => setLoading(false));
  }, [toast]);
  useEffect(() => { load(); }, [load]);

  const inTab = (key) => rows.filter((r) => TABS.find((t) => t.key === key).statuses.includes(statusKey(r)));

  const openEdit = (r) => {
    setErrors({});
    setEditing({ request: r, values: { disableDate: disableDateOf(r) || '', enableDate: enableDateOf(r) || '' } });
  };
  const closeEdit = useCallback(() => !busy && setEditing(null), [busy]);
  const setDate = (key, value) => {
    setEditing((e) => {
      const values = { ...e.values, [key]: value };
      if (key === 'disableDate' && enableOutOfRange(value, values.enableDate)) values.enableDate = '';
      return { ...e, values };
    });
    setErrors((e) => ({ ...e, [key]: undefined }));
  };

  const saveEdit = async () => {
    const { request, values } = editing;
    const err = {};
    if (request.action === 'disable' && !values.disableDate) err.disableDate = 'Choose the Alert Disable Date';
    if (!values.enableDate) err.enableDate = 'Choose the Alert Enable Date';
    setErrors(err);
    if (Object.keys(err).length) return;
    setBusy(true);
    try {
      await api.put(`/alert-requests/${request.id}`, values);
      setEditing(null);
      toast('success', `Request to ${request.action} ${request.criteria_uid} was updated.`);
      await load();
    } catch (ex) {
      setErrors({ ...(ex.errors || {}), form: ex.message });
    } finally {
      setBusy(false);
    }
  };

  const confirmCancel = async () => {
    setBusy(true);
    try {
      await api.post(`/alert-requests/${cancelling.id}/cancel`);
      toast('success', `Request to ${cancelling.action} ${cancelling.criteria_uid} was cancelled. An email has been sent.`);
      setCancelling(null);
      await load();
    } catch (ex) {
      toast('danger', ex.message);
      setCancelling(null);
    } finally {
      setBusy(false);
    }
  };

  const columns = [
    { key: 'app_code', label: 'App Code', filter: 'select', render: (r) => <span className="fw-semibold">{r.app_code}</span> },
    { key: 'alert_type', label: 'Alert Type', filter: 'select', filterValue: (r) => typeText(r.alert_type), render: (r) => typeText(r.alert_type) },
    { key: 'alert_level', label: 'Alert Level', filter: 'select' },
    { key: 'criteria_uid', label: 'Criteria ID', className: 'wrap-cell', render: (r) => <span className="text-break">{r.criteria_uid}</span> },
    {
      key: 'action',
      label: 'Request',
      filter: 'select',
      filterValue: (r) => (r.action === 'disable' ? 'Disable' : 'Enable'),
      render: (r) => <span className={`badge ${r.action === 'disable' ? 'text-bg-danger' : 'text-bg-success'} bg-opacity-75`}>{r.action === 'disable' ? 'Disable' : 'Enable'}</span>,
    },
    { key: 'disable_date', label: 'Disable Date', sortValue: disableDateOf, filterValue: (r) => fmt(disableDateOf(r)), render: (r) => <span className="text-nowrap">{fmt(disableDateOf(r))}</span> },
    { key: 'enable_date', label: 'Enable Date', sortValue: enableDateOf, filterValue: (r) => fmt(enableDateOf(r)), render: (r) => <span className="text-nowrap">{fmt(enableDateOf(r))}</span> },
    {
      key: 'status',
      label: 'Status',
      filter: 'select',
      render: (r) => <span className={`badge ${STATUS_BADGE[statusKey(r)] || 'text-bg-light border'}`}>{show(r.status)}</span>,
    },
    {
      key: 'requester_name',
      label: 'Requested By',
      filter: 'select',
      filterValue: (r) => requestedBy(r),
      render: (r) => <PersonCell id={r.request_by} name={r.requester_name}>{r.mine && <span className="badge text-bg-light border ms-1">You</span>}</PersonCell>,
    },
    { key: 'request_date', label: 'Requested On', filterValue: (r) => fmt(r.request_date), render: (r) => <span className="text-nowrap">{fmt(r.request_date)}</span> },
  ];
  // Cancelled tab: when it was cancelled (cbgm_alert_request.update_date, set by Cancel)
  if (tab === 'cancelled') {
    columns.push({
      key: 'update_date',
      label: 'Cancelled Date',
      sortValue: (r) => r.update_date || '',
      filterValue: (r) => fmt(r.update_date),
      render: (r) => <span className="text-nowrap">{fmt(r.update_date)}</span>,
    });
  }

  if (tab === 'progress') {
    // Edit / Cancel come first in each row
    columns.unshift({
      key: 'actions',
      label: '',
      sortable: false,
      className: 'text-nowrap',
      render: (r) =>
        isQueued(r) && r.can_change ? ( // ADMIN any; APP USER any request of their App Codes; VIEWER none
          <div className="d-inline-flex flex-column gap-1">{/* Edit above Cancel */}
            <button type="button" className="btn btn-sm btn-outline-primary" onClick={() => openEdit(r)}>
              <i className="bi bi-pencil" /> Edit
            </button>
            <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => setCancelling(r)}>
              <i className="bi bi-x-circle" /> Cancel
            </button>
          </div>
        ) : null,
    });
  }

  const tabs = TABS.map((t) => ({ ...t, count: inTab(t.key).length }));
  const req = editing && editing.request;

  return (
    <>
      <div className="card">
        <Tabs tabs={tabs} active={tab} onChange={setTab} />
        <DataTable
          key={tab}
          columns={columns}
          rows={inTab(tab)}
          loading={loading}
          initialSort={{ key: 'request_date', dir: 'desc' }}
          emptyText={tab === 'progress' ? 'No requests in progress' : tab === 'completed' ? 'No completed requests' : 'No cancelled requests'}
          toolbar={
            user.cbgm_role !== 'VIEWER' && ( // VIEWER: view only, no New Request
              <Link to={cbgmUrl('alertRequests')} className="btn btn-sm btn-primary text-nowrap">
                <i className="bi bi-plus-circle me-1" />New Request
              </Link>
            )
          }
        />
      </div>

      <Offcanvas
        show={!!editing}
        title="Edit Request"
        onClose={closeEdit}
        footer={
          <>
            <button type="button" className="btn btn-outline-secondary" disabled={busy} onClick={closeEdit}>Close</button>
            <button type="button" className="btn btn-primary" disabled={busy} onClick={saveEdit}>
              {busy ? <span className="spinner-border spinner-border-sm me-1" /> : <i className="bi bi-check2 me-1" />}
              Save Changes
            </button>
          </>
        }
      >
        {req && (
          <form onSubmit={(e) => { e.preventDefault(); saveEdit(); }}>
            {errors.form && <div className="alert alert-danger py-2">{errors.form}</div>}
            <dl className="edit-summary">
              <dt>App Code</dt><dd>{req.app_code}</dd>
              <dt>Alert Level / Type</dt><dd>{req.alert_level} / {typeText(req.alert_type)}</dd>
              <dt>Criteria ID</dt><dd className="text-break">{req.criteria_uid}</dd>
              <dt>Request</dt><dd>{req.action === 'disable' ? 'Disable the alert, then enable it again' : 'Enable the alert'}</dd>
            </dl>
            <div className="row g-3 offcanvas-fields">
              <AlertDateFields idPrefix="edit" isDisable={req.action === 'disable'} values={editing.values} onChange={setDate} errors={errors} />
            </div>
            <button type="submit" hidden />
          </form>
        )}
      </Offcanvas>

      <ConfirmDialog
        show={!!cancelling}
        title="Cancel request?"
        confirmLabel="Submit"
        cancelLabel="Keep request"
        danger
        busy={busy}
        onConfirm={confirmCancel}
        onClose={() => setCancelling(null)}
      >
        {cancelling && (
          <p className="mb-0">
            Cancel the request to <strong>{cancelling.action}</strong> <span className="text-break">{cancelling.criteria_uid}</span> ({cancelling.app_code})?
            It moves to the Cancelled tab and cannot be edited afterwards.
          </p>
        )}
      </ConfirmDialog>
    </>
  );
}
