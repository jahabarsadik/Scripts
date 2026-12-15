import { useState } from 'react';
import { cbgmApi as api } from '../../api/client';
import DataTable from '../../components/DataTable';
import Tabs from '../../components/Tabs';
import { useToast } from '../../components/Toast';

const OPTIONS = [
  { key: 'onboarding', label: 'New Alert Onboard Request', icon: 'bi-plus-circle', table: 'alert_onboard_request' },
  { key: 'threshold', label: 'Update Threshold Request', icon: 'bi-sliders', table: 'config_service_threshold_history' },
  { key: 'alertRequests', label: 'Alert Enable/Disable Request', icon: 'bi-toggles', table: 'cbgm_alert_request' },
  { key: 'blackout', label: 'Application Blackout Request', icon: 'bi-moon-stars', table: 'cbgm_app_blackout_request' },
  { key: 'sop', label: 'Update SOP ID Request', icon: 'bi-journal-text', table: 'cbgm_sop_id_request' },
  { key: 'tier2', label: 'Tier-2 Journey Request', icon: 'bi-signpost-split', table: 'c2e_mtj_journey_app_request' },
];

const pad = (n) => String(n).padStart(2, '0');
const fileName = (d = new Date()) => `CBGM_Report_${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}.xlsx`;

/**
 * CBGM Reports: choose report types, Submit to see the records, then download them as one Excel
 * workbook with a sheet per report.
 */
export default function ReportsPage() {
  const toast = useToast();
  const [selected, setSelected] = useState([]);
  const [result, setResult] = useState(null); // { [type]: { title, columns, rows } }
  const [types, setTypes] = useState([]); // types in the current result
  const [tab, setTab] = useState(null);
  const [loading, setLoading] = useState(false);
  const [downloading, setDownloading] = useState(false);

  const all = selected.length === OPTIONS.length;
  const toggle = (key) => setSelected((s) => (s.includes(key) ? s.filter((k) => k !== key) : [...s, key]));
  const query = (keys) => `types=${OPTIONS.map((o) => o.key).filter((k) => keys.includes(k)).join(',')}`;

  const submit = async (e) => {
    e.preventDefault();
    if (!selected.length) return toast('warning', 'Select at least one report');
    setLoading(true);
    try {
      const data = await api.get(`/reports?${query(selected)}`, { spin: true }); // Submit: show the busy spinner
      const keys = OPTIONS.map((o) => o.key).filter((k) => data[k]);
      setResult(data);
      setTypes(keys);
      setTab(keys[0]);
    } catch (ex) {
      toast('danger', ex.message);
    } finally {
      setLoading(false);
    }
  };

  const download = async () => {
    setDownloading(true);
    try {
      await api.download(`/reports/download?${query(types)}`, fileName());
      toast('success', 'Excel report downloaded.');
    } catch (ex) {
      toast('danger', ex.message);
    } finally {
      setDownloading(false);
    }
  };

  const current = result && tab && result[tab];
  const columns = current
    ? current.columns.map((c) => ({ key: c.key, label: c.header, className: c.width >= 30 ? 'wrap-cell' : '', render: (r) => (r[c.key] === null || r[c.key] === undefined || r[c.key] === '' ? '—' : String(r[c.key])) }))
    : [];

  return (
    <>
      <div className="card mb-4">
        <div className="card-body p-4">
          <form onSubmit={submit} noValidate>
            <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
              <h2 className="h6 fw-bold mb-0">Select reports</h2>
              <div className="form-check form-switch mb-0">
                <input
                  id="rp-all"
                  className="form-check-input"
                  type="checkbox"
                  role="switch"
                  checked={all}
                  ref={(el) => el && (el.indeterminate = selected.length > 0 && !all)}
                  onChange={() => setSelected(all ? [] : OPTIONS.map((o) => o.key))}
                />
                <label className="form-check-label fw-semibold" htmlFor="rp-all">Select all</label>
              </div>
            </div>
            <div className="row g-3">
              {OPTIONS.map((o) => (
                <div className="col-md-6 col-xl-3" key={o.key}>
                  <label className={`report-option ${selected.includes(o.key) ? 'is-selected' : ''}`} htmlFor={`rp-${o.key}`}>
                    <i className={`bi ${o.icon} report-option-icon`} />
                    <span className="fw-semibold report-option-name">{o.label}</span>
                    {/* toggle switch (instead of a checkbox) on the right of the tile */}
                    <span className="form-check form-switch m-0 ms-auto">
                      <input id={`rp-${o.key}`} type="checkbox" role="switch" className="form-check-input" checked={selected.includes(o.key)} onChange={() => toggle(o.key)} />
                    </span>
                  </label>
                </div>
              ))}
            </div>
            <div className="d-flex gap-2 pt-4">
              <button type="submit" className="btn btn-primary px-4" disabled={loading || !selected.length}>
                {loading ? <span className="spinner-border spinner-border-sm me-1" /> : <i className="bi bi-search me-1" />}
                Submit
              </button>
              <button type="button" className="btn btn-outline-secondary" disabled={loading || (!selected.length && !result)} onClick={() => { setSelected([]); setResult(null); }}>
                Reset
              </button>
            </div>
          </form>
        </div>
      </div>

      {result && (
        <div className="card">
          <Tabs
            tabs={types.map((t) => ({ key: t, label: OPTIONS.find((o) => o.key === t).label, icon: OPTIONS.find((o) => o.key === t).icon, count: result[t].rows.length }))}
            active={tab}
            onChange={setTab}
          />
          {current && current.note && <div className="alert alert-warning m-3 mb-0 py-2 small"><i className="bi bi-exclamation-triangle me-1" />{current.note}</div>}
          <DataTable
            key={tab}
            columns={columns}
            rows={current ? current.rows.map((r, i) => ({ ...r, id: i + 1 })) : []}
            emptyText="No records"
            toolbar={
              <button type="button" className="btn btn-sm btn-success text-nowrap" onClick={download} disabled={downloading}>
                {downloading ? <span className="spinner-border spinner-border-sm me-1" /> : <i className="bi bi-file-earmark-excel me-1" />}
                Download Excel ({types.length} sheet{types.length === 1 ? '' : 's'})
              </button>
            }
          />
        </div>
      )}
    </>
  );
}
