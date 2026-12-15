import { useEffect, useState } from 'react';
import { cbgmApi as api } from '../../api/client';
import SearchableSelect from '../../components/SearchableSelect';
import Pager, { usePaging } from '../../components/Pager';
import Modal from '../../components/Modal';
import { useToast } from '../../components/Toast';
import { typeText } from '../../utils';

const SOP_MAX = 100; // cbgm_sop_id_request.new_sop_id length (routes/cbgm/sop.js)
// Allowed SOP IDs: <APPCODE>_ then A_, T_ or HC_ + digits, or B_ + text without "_"
// (e.g. P2P-SG_A_123, P2P-SG_HC_45, P2P-SG_B_Payment); same rule in routes/cbgm/sop.js
const escapeRegex = (v) => String(v).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const sopPattern = (appCode) => new RegExp(`^${escapeRegex(appCode)}_((A|T|HC)_[0-9]+|B_[^_]+)$`);
const show = (v) => (v === null || v === undefined || v === '' ? '—' : v);
const same = (a, b) => String(a ?? '').trim() === String(b ?? '').trim();

function sopError(value, appCode) {
  const v = String(value ?? '').trim();
  if (!v) return 'SOP ID is required';
  if (v.length > SOP_MAX) return `At most ${SOP_MAX} characters`;
  if (!sopPattern(appCode).test(v)) return `Must be ${appCode}_A_, _T_ or _HC_ + digits, or ${appCode}_B_ + text (e.g. ${appCode}_A_123)`;
  return null;
}

// Load a list when `ready` ([] when not); null while loading
function useOptions(url, ready, reload = 0) {
  const [options, setOptions] = useState([]);
  useEffect(() => {
    if (!ready) return setOptions([]);
    let current = true;
    setOptions(null);
    api.get(url).then((o) => current && setOptions(o)).catch(() => current && setOptions([]));
    return () => { current = false; };
  }, [url, ready, reload]);
  return options;
}

const placeholderFor = (options, label) => (options === null ? 'Loading...' : options.length ? `Select ${label}...` : `No ${label}s found`);
const EMPTY_FILTERS = { service_name: '', alert_type: '', alert_level: '', uid: '' };

/**
 * CBGM Update SOP ID: App Code -> SRE Lead (cbgm_sre_lead_apps for the App Code, not me) -> its alerts (alert_criteria).
 * Turn a row on to edit its SOP ID; Submit shows the changes, Confirm saves one request per alert
 * (cbgm_sop_id_request) and emails the SRE Lead. alert_criteria.SOP_ID changes when they approve on My Approval.
 * An alert whose request is still waiting cannot be turned on.
 */
export default function SopForm() {
  const toast = useToast();
  const [appCode, setAppCode] = useState('');
  const [sreLeadId, setSreLeadId] = useState('');
  const [edits, setEdits] = useState({}); // { [uid]: new SOP ID } for rows turned on
  const [errors, setErrors] = useState({});
  const [rowErrors, setRowErrors] = useState({}); // from the API
  const [review, setReview] = useState(null); // changes shown in the confirm popup
  const [saving, setSaving] = useState(false);
  const [reload, setReload] = useState(0);
  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState(EMPTY_FILTERS);

  const appCodes = useOptions('/sop/app-codes', true);
  const rows = useOptions(`/sop/criteria?${new URLSearchParams({ appCode })}`, !!appCode, reload);
  const leads = useOptions(`/sop/sre-leads?${new URLSearchParams({ appCode })}`, !!appCode);
  const noLeads = !!appCode && Array.isArray(leads) && !leads.length;
  // The only SRE Lead of the App Code is chosen straight away
  useEffect(() => { if (Array.isArray(leads) && leads.length === 1) setSreLeadId((v) => v || leads[0].value); }, [leads]);

  const reset = () => { setEdits({}); setRowErrors({}); setErrors({}); };
  const clearFilters = () => { setSearch(''); setFilters(EMPTY_FILTERS); };
  const chooseApp = (v) => { setAppCode(v); setSreLeadId(''); reset(); clearFilters(); };

  // Search (all columns) + per-column filters; turned-on rows keep their edits while hidden
  const distinct = (key) => [...new Set((rows || []).map((r) => r[key]).filter(Boolean))].sort();
  const term = search.trim().toLowerCase();
  const contains = (v, f) => String(v ?? '').toLowerCase().includes(f.trim().toLowerCase());
  const visibleRows = (rows || []).filter(
    (r) =>
      (!term || [r.service_name, r.alert_type, r.alert_level, r.uid, r.sop_id].some((v) => String(v ?? '').toLowerCase().includes(term))) &&
      (!filters.service_name || contains(r.service_name, filters.service_name)) &&
      (!filters.uid || contains(r.uid, filters.uid)) &&
      (!filters.alert_type || r.alert_type === filters.alert_type) &&
      (!filters.alert_level || r.alert_level === filters.alert_level)
  );
  const filtering = !!(term || Object.values(filters).some(Boolean));
  const paging = usePaging(visibleRows, [appCode, search, filters, reload]); // 10 rows per page; back to page 1 on a new search

  const toggle = (r) =>
    setEdits((e) => {
      const next = { ...e };
      if (r.uid in next) delete next[r.uid]; // off: back to the saved SOP ID
      else next[r.uid] = r.sop_id ?? '';
      return next;
    });

  const changed = () => (rows || []).filter((r) => r.uid in edits && !same(edits[r.uid], r.sop_id)).map((r) => ({ r, sopId: String(edits[r.uid]).trim() }));

  const submit = (ev) => {
    ev.preventDefault();
    if (!appCode) return setErrors({ appCode: 'Select an App Code' });
    if (!sreLeadId) return setErrors({ sreLeadId: 'Select the SRE Lead' });
    if ((rows || []).some((r) => r.uid in edits && sopError(edits[r.uid], appCode))) return toast('danger', 'Please correct the highlighted SOP IDs');
    const list = changed();
    if (!list.length) return toast('warning', 'Turn on an alert and change its SOP ID');
    setReview(list);
  };

  const confirm = async () => {
    setSaving(true);
    try {
      const res = await api.post('/sop', { appCode, sreLeadId, changes: review.map(({ r, sopId }) => ({ uid: r.uid, sopId })) });
      setReview(null);
      reset();
      setReload((n) => n + 1);
      toast('success', `SOP ID change for ${res.count} alert${res.count === 1 ? '' : 's'} was sent to ${res.sreLead} for approval.`);
    } catch (ex) {
      setReview(null);
      setRowErrors((ex.errors && ex.errors.rows) || {});
      if (ex.errors && ex.errors.sreLeadId) setErrors({ sreLeadId: ex.errors.sreLeadId });
      setReload((n) => n + 1); // e.g. someone else's request is now waiting for one of these alerts
      toast('danger', ex.message);
    } finally {
      setSaving(false);
    }
  };

  const onCount = Object.keys(edits).length;
  const COLS = 6;

  return (
    <div className="card">
      <div className="card-body p-4">
        <form onSubmit={submit} noValidate>
          <div className="row g-3">
            <div className="col-md-4">
              <label className="form-label fw-semibold" htmlFor="sop-app">App Code <span className="text-danger">*</span></label>
              <SearchableSelect id="sop-app" options={appCodes || []} value={appCode} onChange={chooseApp} placeholder={placeholderFor(appCodes, 'App Code')} invalid={!!errors.appCode} />
              {errors.appCode ? <div className="invalid-feedback d-block">{errors.appCode}</div> : appCodes && !appCodes.length && (
                <div className="form-text text-danger">No App Codes are assigned to you. Contact CBGM Support Team to assign application to you</div>
              )}
            </div>
            {/* SRE Lead who approves the change (cbgm_sre_lead_apps for the App Code; you are left out) */}
            <div className="col-md-4">
              <label className="form-label fw-semibold" htmlFor="sop-sre-lead">SRE Lead <span className="text-danger">*</span></label>
              <SearchableSelect
                id="sop-sre-lead"
                options={leads || []}
                value={sreLeadId}
                onChange={(v) => { setSreLeadId(v); setErrors((e) => ({ ...e, sreLeadId: undefined })); }}
                placeholder={!appCode ? 'Select an App Code first' : leads === null ? 'Loading...' : leads.length ? 'Select SRE Lead...' : 'No SRE Lead for this App Code'}
                disabled={!appCode || !leads || !leads.length}
                invalid={!!errors.sreLeadId}
              />
              {errors.sreLeadId ? (
                <div className="invalid-feedback d-block">{errors.sreLeadId}</div>
              ) : noLeads ? (
                <div className="form-text text-danger">{appCode} has no other SRE Lead to approve it. Contact CBGM Support Team to add one (Manage SRE Leads).</div>
              ) : (
                appCode && <div className="form-text">The SRE Lead approves the change under My Approval.</div>
              )}
            </div>
          </div>

          {appCode && rows && rows.length > 0 && (
            <div className="d-flex flex-wrap align-items-center gap-2 mt-4">
              <div className="input-group input-group-sm search-box">
                <span className="input-group-text"><i className="bi bi-search" /></span>
                <input type="search" className="form-control" placeholder="Search alerts..." aria-label="Search alerts" value={search} onChange={(e) => setSearch(e.target.value)} />
              </div>
              <button type="button" className="btn btn-sm btn-outline-secondary text-nowrap" disabled={!filtering} onClick={clearFilters}>
                <i className="bi bi-x-circle" /> Clear filters
              </button>
              <span className="small text-body-secondary ms-auto">
                Showing {visibleRows.length} of {rows.length} alert{rows.length === 1 ? '' : 's'}
              </span>
            </div>
          )}
          {appCode && (
            <div className="table-responsive mt-2 threshold-table-wrap">
              <table className="table align-middle mb-0 data-table threshold-table">
                <thead>
                  <tr>
                    <th className="text-center" style={{ width: 70 }}>Edit</th>
                    <th>Service Name</th>
                    <th>Alert Type</th>
                    <th>Alert Level</th>
                    <th>Criteria ID</th>
                    <th className="text-center" style={{ width: 220 }}>SOP ID</th>
                  </tr>
                  {rows && rows.length > 0 && (
                    <tr className="filter-row">
                      <th />
                      <th>
                        <input className={`form-control form-control-sm ${filters.service_name ? 'filter-active' : ''}`} placeholder="Filter..." aria-label="Filter Service Name"
                          value={filters.service_name} onChange={(e) => setFilters((f) => ({ ...f, service_name: e.target.value }))} />
                      </th>
                      {['alert_type', 'alert_level'].map((key) => (
                        <th key={key}>
                          <select
                            className={`form-select form-select-sm ${filters[key] ? 'filter-active' : ''}`}
                            aria-label={`Filter ${key === 'alert_type' ? 'Alert Type' : 'Alert Level'}`}
                            value={filters[key]}
                            onChange={(e) => setFilters((f) => ({ ...f, [key]: e.target.value }))}
                          >
                            <option value="">All</option>
                            {distinct(key).map((v) => <option key={v} value={v}>{key === 'alert_type' ? typeText(v) : v}</option>)}
                          </select>
                        </th>
                      ))}
                      <th>
                        <input className={`form-control form-control-sm ${filters.uid ? 'filter-active' : ''}`} placeholder="Filter..." aria-label="Filter Criteria ID"
                          value={filters.uid} onChange={(e) => setFilters((f) => ({ ...f, uid: e.target.value }))} />
                      </th>
                      <th />
                    </tr>
                  )}
                </thead>
                <tbody>
                  {rows === null && (
                    <tr><td colSpan={COLS} className="text-center text-body-secondary py-4"><span className="spinner-border spinner-border-sm me-2" />Loading alerts...</td></tr>
                  )}
                  {rows && !rows.length && (
                    <tr><td colSpan={COLS} className="text-center text-body-secondary py-4">No alerts found for {appCode}</td></tr>
                  )}
                  {rows && rows.length > 0 && !visibleRows.length && (
                    <tr><td colSpan={COLS} className="text-center text-body-secondary py-4">No alerts match the search</td></tr>
                  )}
                  {paging.pageRows.map((r) => {
                    const on = r.uid in edits;
                    const pending = !!r.pending; // a request for this alert is waiting for the SRE Lead
                    const value = on ? edits[r.uid] : r.sop_id ?? '';
                    const err = on ? sopError(value, appCode) || rowErrors[r.uid] : null;
                    return (
                      <tr key={r.id} className={on ? 'row-editing' : ''}>
                        <td className="text-center">
                          <div className="form-check form-switch d-inline-block m-0" title={pending ? 'A change is waiting for approval' : 'Turn on to edit the SOP ID'}>
                            <input className="form-check-input" type="checkbox" role="switch" aria-label={`Edit SOP ID for ${r.uid}`} checked={on} disabled={pending} onChange={() => toggle(r)} />
                          </div>
                        </td>
                        <td className="wrap-cell"><span className="text-break">{show(r.service_name)}</span></td>
                        <td>{show(typeText(r.alert_type))}</td>
                        <td>{show(r.alert_level)}</td>
                        <td className="wrap-cell"><span className="text-break small">{r.uid}</span></td>
                        <td>
                          <input
                            type="text"
                            className={`form-control form-control-sm text-center ${err ? 'is-invalid' : ''} ${on && !same(value, r.sop_id) ? 'value-changed' : ''}`}
                            maxLength={SOP_MAX}
                            value={value}
                            placeholder={on ? `${appCode}_A_123` : ''}
                            disabled={!on}
                            aria-label={`SOP ID for ${r.uid}`}
                            onChange={(ev) => setEdits((e) => ({ ...e, [r.uid]: ev.target.value }))}
                          />
                          {err && <div className="invalid-feedback">{err}</div>}
                          {pending && <div className="small text-center mt-1"><span className="badge text-bg-warning">Waiting for approval</span></div>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {appCode && <Pager paging={paging} label="alerts" />}

          <div className="d-flex flex-wrap align-items-center gap-2 pt-4">
            <button type="submit" className="btn btn-primary px-4" disabled={!appCode || !onCount || noLeads}>
              <i className="bi bi-send me-1" />Submit
            </button>
            <button type="button" className="btn btn-outline-secondary" onClick={reset} disabled={!onCount}>Reset</button>
            {onCount > 0 && <span className="small text-body-secondary ms-2">{onCount} alert{onCount === 1 ? '' : 's'} turned on for editing</span>}
          </div>
        </form>
      </div>

      <Modal
        show={!!review}
        title="Confirm SOP ID changes"
        redHeader
        onClose={() => !saving && setReview(null)}
        footer={
          <>
            <button type="button" className="btn btn-outline-secondary" disabled={saving} onClick={() => setReview(null)}>Back</button>
            <button type="button" className="btn btn-primary" disabled={saving} onClick={confirm}>
              {saving ? <span className="spinner-border spinner-border-sm me-1" /> : <i className="bi bi-check2 me-1" />}
              Confirm & Submit
            </button>
          </>
        }
      >
        {review && (
          <>
            <dl className="edit-summary">
              <dt>App Code</dt><dd>{appCode}</dd>
              <dt>SRE Lead</dt><dd>{((leads || []).find((l) => l.value === sreLeadId) || {}).label || sreLeadId}</dd>
              <dt>Alerts</dt><dd>{review.length}</dd>
            </dl>
            <div className="table-responsive">
              <table className="table table-sm align-middle review-table">
                <thead>
                  <tr><th>Service</th><th>Alert Type / Level</th><th>Criteria ID</th><th>Current</th><th>New</th></tr>
                </thead>
                <tbody>
                  {review.map(({ r, sopId }) => (
                    <tr key={r.uid}>
                      <td className="text-break">{show(r.service_name)}</td>
                      <td>{show(typeText(r.alert_type))} / {show(r.alert_level)}</td>
                      <td className="text-break small">{r.uid}</td>
                      <td className="text-body-secondary">{show(r.sop_id)}</td>
                      <td className="fw-bold text-primary text-break">{sopId}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="alert alert-info mb-0 d-flex">
              <i className="bi bi-info-circle me-2" />
              <div>The SOP IDs change once the SRE Lead approves.</div>
            </div>
          </>
        )}
      </Modal>
    </div>
  );
}
