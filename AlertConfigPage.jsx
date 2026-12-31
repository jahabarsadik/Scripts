import { useCallback, useEffect, useRef, useState } from 'react';
import { cbgmApi as api } from '../../api/client';
import DataTable from '../../components/DataTable';
import Modal from '../../components/Modal';
import Offcanvas from '../../components/Offcanvas';
import SearchableSelect from '../../components/SearchableSelect';
import Tabs from '../../components/Tabs';
import { useToast } from '../../components/Toast';
import AlertDisablePanel from './AlertDisablePanel';

/*
 * CBGM > Admin > Alert Config (CBGM admins only; API /api/cbgm/alert-config, routes/cbgm/alertConfig.js). Tabs:
 *   Disable Alert Permanently (first, AlertDisablePanel.jsx: alert_criteria.requiresnocupdate -> 0),
 *   Config Section (config_section_details), Host (host), Host Group (hostgroup).
 * Each tab: a table with Edit on every row and Add in the table header; both open a side panel with the fields
 * (Config Section's Add: a pop-up with several rows side by side, SectionAddModal; Upload Excel (.xlsx with App Code,
 * Config Header, Key, Value) fills that pop-up with the sheet's rows to check before Save; Template: an empty sheet).
 * App Code fields (app_code, hostGroupName, HOSTGROUP_CATEGORY, HOSTGROUP_NAME) list the App Codes of
 * config_service_threshold. Add fills in config.js alertConfigDefaults (e.g. HOST_AGENT_DIR /cbgm).
 */

const yesNo = (v) => (v === null || v === undefined || v === '' ? '—' : Number(v) === 1 ? 'Yes' : 'No');
const show = (v) => (v === null || v === undefined || v === '' ? '—' : String(v));
const when = (v) => (v ? String(v).replace('T', ' ').slice(0, 16) : '—');

// Fields per tab: key (column), label, type: text | textarea | appCode | flag | int | hostgroup; table: shown as a column
const TABS = {
  section: {
    label: 'Config Section',
    fields: [
      { key: 'app_code', label: 'App Code', type: 'appCode', required: true, table: true },
      { key: 'config_header', label: 'Config Header', type: 'text', required: true, table: true },
      { key: 'key', label: 'Key', type: 'text', table: true },
      { key: 'value', label: 'Value', type: 'textarea', table: true },
      { key: 'valid_id', label: 'Active', type: 'flag', required: true, table: true },
    ],
    extra: [{ key: 'change_by', label: 'Changed By' }, { key: 'change_time', label: 'Changed On', time: true }],
  },
  host: {
    label: 'Host',
    fields: [
      { key: 'hostName', label: 'Host Name', type: 'text', required: true, table: true },
      { key: 'HOST_IP', label: 'Host IP', type: 'text', table: true },
      { key: 'hostGroupName', label: 'Host Group Name', type: 'appCode', required: true, table: true },
      { key: 'HOST_AGENT_DIR', label: 'Host Agent Dir', type: 'text', table: true },
      { key: 'HOST_INTERFACE_ID', label: 'Host Interface ID', type: 'text', table: true },
      { key: 'HOSTGROUPID', label: 'Host Group ID', type: 'hostgroup' },
      { key: 'SUB_GRP', label: 'Sub Group', type: 'text' },
      { key: 'HOST_CTRY_MAP_ID', label: 'Host Country Map ID', type: 'int', required: true },
      { key: 'ISM_GRP', label: 'ISM Group', type: 'text', table: true },
      { key: 'isActive', label: 'Active', type: 'flag', required: true, table: true },
    ],
    extra: [{ key: 'CREATED_DT', label: 'Created', time: true }, { key: 'LAST_UPDATED_DT', label: 'Last Updated', time: true }],
  },
  hostgroup: {
    label: 'Host Group',
    fields: [
      { key: 'HOSTGROUP_NAME', label: 'Host Group Name', type: 'appCode', required: true, table: true },
      { key: 'HOSTGROUP_CATEGORY', label: 'Host Group Category', type: 'appCode', required: true, table: true },
      { key: 'HOSTGRP_CODE', label: 'Host Group Code', type: 'text', table: true },
      { key: 'ISM_GRP', label: 'ISM Group', type: 'text', table: true },
      { key: 'DEPT_CODE', label: 'Dept Code', type: 'text', table: true },
      { key: 'CATEGORY', label: 'Category', type: 'text', table: true },
      { key: 'IS_GRPCODE_SHARED', label: 'Group Code Shared', type: 'flag' },
      { key: 'isActive', label: 'Active', type: 'flag', required: true, table: true },
    ],
    extra: [{ key: 'CREATED_DT', label: 'Created', time: true }, { key: 'LAST_UPDATED_DT', label: 'Last Updated', time: true }],
  },
};

// Side panel: Add (row = null, values = defaults) or Edit (row)
function EditPanel({ tab, row, options, onClose, onSaved }) {
  const toast = useToast();
  const def = TABS[tab];
  const start = () => Object.fromEntries(def.fields.map((f) => {
    const v = row ? row[f.key] : (options.defaults[tab] || {})[f.key];
    return [f.key, v === null || v === undefined ? '' : String(v)];
  }));
  const [values, setValues] = useState(start);
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const set = (k, v) => { setValues((x) => ({ ...x, [k]: v })); setErrors((e) => ({ ...e, [k]: undefined })); };

  const save = async () => {
    const e = {};
    def.fields.forEach((f) => { if (f.required && !String(values[f.key] ?? '').trim()) e[f.key] = 'Required'; });
    setErrors(e);
    if (Object.keys(e).length) return toast('danger', 'Please complete the highlighted fields');
    setSaving(true);
    try {
      if (row) await api.put(`/alert-config/${tab}/${row.id}`, values);
      else await api.post(`/alert-config/${tab}`, values);
      toast('success', `${def.label} ${row ? 'saved' : 'added'}.`);
      onSaved();
    } catch (ex) {
      setErrors(ex.errors || {});
      toast('danger', ex.message);
    } finally {
      setSaving(false);
    }
  };

  const input = (f) => {
    const id = `ac-${tab}-${f.key}`;
    const invalid = errors[f.key] ? 'is-invalid' : '';
    if (f.type === 'appCode') {
      return <SearchableSelect id={id} options={options.appCodes} value={values[f.key]} onChange={(v) => set(f.key, v || '')} placeholder="Select App Code..." invalid={!!errors[f.key]} />;
    }
    if (f.type === 'hostgroup') {
      return (
        <SearchableSelect id={id} options={options.hostgroups.map((h) => ({ value: String(h.id), label: `${h.id} – ${h.name}` }))} value={values[f.key]}
          onChange={(v) => set(f.key, v || '')} placeholder="None (NULL)" invalid={!!errors[f.key]} />
      );
    }
    if (f.type === 'flag') {
      return (
        <div className="form-check form-switch mt-1">
          <input id={id} className="form-check-input" type="checkbox" role="switch" checked={values[f.key] === '1'} onChange={(ev) => set(f.key, ev.target.checked ? '1' : '0')} />
          <label className="form-check-label" htmlFor={id}>{values[f.key] === '1' ? 'Yes' : 'No'}</label>
        </div>
      );
    }
    if (f.type === 'textarea') {
      return <textarea id={id} rows={3} className={`form-control ${invalid}`} value={values[f.key]} onChange={(ev) => set(f.key, ev.target.value)} />;
    }
    return <input id={id} type={f.type === 'int' ? 'number' : 'text'} className={`form-control ${invalid}`} value={values[f.key]} onChange={(ev) => set(f.key, ev.target.value)} />;
  };

  return (
    <Offcanvas show title={row ? `Edit ${def.label}` : `Add ${def.label}`} onClose={() => !saving && onClose()}
      footer={
        <>
          <button type="button" className="btn btn-outline-secondary" onClick={onClose} disabled={saving}>Cancel</button>
          <button type="button" className="btn btn-primary" onClick={save} disabled={saving}>
            {saving ? <span className="spinner-border spinner-border-sm me-1" /> : <i className="bi bi-check2 me-1" />}{row ? 'Save' : 'Add'}
          </button>
        </>
      }>
      <form onSubmit={(ev) => { ev.preventDefault(); save(); }} noValidate>
        {def.fields.map((f) => (
          <div className="mb-3" key={f.key}>
            <label className="form-label fw-semibold" htmlFor={`ac-${tab}-${f.key}`}>
              {f.label} <span className="fw-normal text-body-secondary">({f.key})</span> {f.required && <span className="text-danger">*</span>}
            </label>
            {input(f)}
            {errors[f.key] && <div className="invalid-feedback d-block">{errors[f.key]}</div>}
          </div>
        ))}
        {row && (
          <dl className="small text-body-secondary mb-0">
            {def.extra.map((x) => <div key={x.key}><dt className="d-inline fw-semibold">{x.label}: </dt><dd className="d-inline">{x.time ? when(row[x.key]) : show(row[x.key])}</dd></div>)}
          </dl>
        )}
      </form>
    </Offcanvas>
  );
}

/**
 * Config Section > Add (and Upload Excel): a pop-up with one row per entry, the fields side by side (no Active: every
 * row is saved active, valid_id 1). "Add another" copies App Code and Config Header from the row above (Key / Value
 * empty). Save adds every row (POST /alert-config/section/batch, all or nothing).
 * imported: { name, rows } from an uploaded Excel sheet: the pop-up starts with those rows to check and change.
 */
const SECTION_INPUTS = TABS.section.fields.filter((f) => f.key !== 'valid_id');
function SectionAddModal({ options, imported, onClose, onSaved }) {
  const toast = useToast();
  const fields = SECTION_INPUTS;
  const rid = () => Math.random().toString(36).slice(2);
  const blank = (from) => ({
    rid: rid(),
    ...Object.fromEntries(fields.map((f) => [f.key, ''])),
    ...(from ? { app_code: from.app_code, config_header: from.config_header } : {}),
  });
  // App Codes of an uploaded sheet that are not in config_service_threshold are marked straight away
  const appCheck = (list) => list.map((r) => (r.app_code && !options.appCodes.includes(r.app_code)
    ? { app_code: `${r.app_code} is not an App Code of config_service_threshold` } : {}));
  const startRows = imported ? imported.rows.map((r) => ({ rid: rid(), app_code: r.app_code || '', config_header: r.config_header || '', key: r.key || '', value: r.value || '' })) : [blank()];
  const [rows, setRows] = useState(startRows);
  const [errors, setErrors] = useState(() => (imported ? appCheck(startRows) : [])); // per row { field: message }
  const [saving, setSaving] = useState(false);
  const set = (i, k, v) => {
    setRows((list) => list.map((r, n) => (n === i ? { ...r, [k]: v } : r)));
    setErrors((e) => e.map((x, n) => (n === i ? { ...x, [k]: undefined } : x)));
  };
  const addRow = () => setRows((list) => [...list, blank(list[list.length - 1])]);
  const removeRow = (i) => { setRows((list) => list.filter((_, n) => n !== i)); setErrors((e) => e.filter((_, n) => n !== i)); };

  const save = async () => {
    const apps = appCheck(rows);
    const e = rows.map((r, i) => ({ ...apps[i], ...Object.fromEntries(fields.filter((f) => f.required && !String(r[f.key] ?? '').trim()).map((f) => [f.key, 'Required'])) }));
    setErrors(e);
    if (e.some((x) => Object.keys(x).length)) return toast('danger', 'Please complete the highlighted fields');
    setSaving(true);
    try {
      const res = await api.post('/alert-config/section/batch', { rows: rows.map(({ rid: _rid, ...r }) => ({ ...r, valid_id: '1' })) }); // always active
      toast('success', `${res.ids.length} Config Section row${res.ids.length === 1 ? '' : 's'} added.`);
      onSaved();
    } catch (ex) {
      setErrors((ex.errors && ex.errors.rows) || []);
      toast('danger', ex.message);
    } finally {
      setSaving(false);
    }
  };

  const cell = (r, i, f) => {
    const id = `acs-${i}-${f.key}`;
    const err = (errors[i] || {})[f.key];
    if (f.type === 'appCode') {
      return <SearchableSelect id={id} options={options.appCodes} value={r[f.key]} onChange={(v) => set(i, f.key, v || '')} placeholder="Select..." invalid={!!err} />;
    }
    if (f.type === 'flag') {
      return (
        <div className="form-check form-switch mt-2">
          <input id={id} className="form-check-input" type="checkbox" role="switch" checked={r[f.key] === '1'} onChange={(ev) => set(i, f.key, ev.target.checked ? '1' : '0')} />
          <label className="form-check-label" htmlFor={id}>{r[f.key] === '1' ? 'Yes' : 'No'}</label>
        </div>
      );
    }
    return <input id={id} type="text" className={`form-control ${err ? 'is-invalid' : ''}`} value={r[f.key]} onChange={(ev) => set(i, f.key, ev.target.value)} />;
  };
  // Column widths (Bootstrap grid): App Code, Config Header, Key, Value, Active
  // Config Header, Key and Value share the rest equally (same width); the remove button only its own width
  const COL = { app_code: 'col-md-2', config_header: 'col-md', key: 'col-md', value: 'col-md' };

  return (
    <Modal show size="xl" redHeader title={imported ? `Add Config Section – ${imported.name} (${rows.length} row${rows.length === 1 ? '' : 's'})` : 'Add Config Section'} onClose={() => !saving && onClose()}
      footer={
        <>
          <button type="button" className="btn btn-outline-secondary" onClick={onClose} disabled={saving}>Cancel</button>
          <button type="button" className="btn btn-primary" onClick={save} disabled={saving}>
            {saving ? <span className="spinner-border spinner-border-sm me-1" /> : <i className="bi bi-check2 me-1" />}Save {rows.length > 1 ? `${rows.length} rows` : ''}
          </button>
        </>
      }>
      {imported && <div className="alert alert-info small py-2">Rows from the Excel sheet: check or change them, then Save. Nothing is saved until you do.</div>}
      {/* Field names once, side by side (computer); each row repeats them on phones */}
      <div className="row g-2 d-none d-md-flex fw-semibold small mb-1">
        {fields.map((f) => (
          <div key={f.key} className={COL[f.key]}>{f.label} <span className="fw-normal text-body-secondary">({f.key})</span> {f.required && <span className="text-danger">*</span>}</div>
        ))}
        <div className="col-md-auto" style={{ minWidth: 40 }} />{/* above the remove buttons */}
      </div>
      {rows.map((r, i) => (
        <div key={r.rid} className="row g-2 align-items-start border-bottom pb-2 mb-2">
          {fields.map((f) => (
            <div key={f.key} className={COL[f.key]}>
              <label className="form-label small fw-semibold d-md-none mb-1" htmlFor={`acs-${i}-${f.key}`}>{f.label} ({f.key})</label>
              {cell(r, i, f)}
              {(errors[i] || {})[f.key] && <div className="invalid-feedback d-block">{errors[i][f.key]}</div>}
            </div>
          ))}
          <div className="col-md-auto text-md-end" style={{ minWidth: 40 }}>
            {rows.length > 1 && (
              <button type="button" className="btn btn-outline-danger btn-sm mt-1" aria-label={`Remove row ${i + 1}`} onClick={() => removeRow(i)}>
                <i className="bi bi-x-lg" />
              </button>
            )}
          </div>
        </div>
      ))}
      <button type="button" className="btn btn-sm btn-outline-primary" onClick={addRow} disabled={rows.length >= 500}>
        <i className="bi bi-plus-lg me-1" />Add another
      </button>
      <span className="small text-body-secondary ms-2">App Code and Config Header are copied from the row above.</span>
    </Modal>
  );
}

export default function AlertConfigPage() {
  const toast = useToast();
  const [tab, setTab] = useState('disable'); // Disable Alert Permanently first
  const [rows, setRows] = useState({ section: null, host: null, hostgroup: null });
  const [options, setOptions] = useState(null); // { appCodes, hostgroups, defaults }
  const [editing, setEditing] = useState(null); // { row } (row null = Add); { imported } = rows from an Excel sheet
  const fileInput = useRef(null);
  // Config Section > Upload Excel: the server reads the sheet (nothing saved), the Add pop-up shows the rows
  const uploadExcel = async (file) => {
    if (!file) return;
    if (!/\.xlsx$/i.test(file.name)) return toast('danger', 'Choose an Excel file (.xlsx). An old .xls file: save it as .xlsx first.');
    if (file.size > 2 * 1024 * 1024) return toast('danger', `${file.name} is larger than 2 MB`);
    try {
      const r = await api.upload(`/alert-config/section/import?name=${encodeURIComponent(file.name)}`, file);
      setEditing({ row: null, imported: { name: file.name, rows: r.rows } });
    } catch (e) {
      toast('danger', e.message);
    }
  };

  const loadOptions = useCallback(() => api.get('/alert-config/options').then(setOptions).catch((e) => toast('danger', e.message)), [toast]);
  const load = useCallback((t) => {
    setRows((r) => ({ ...r, [t]: null }));
    return api.get(`/alert-config/${t}`).then((list) => setRows((r) => ({ ...r, [t]: list }))).catch((e) => { setRows((r) => ({ ...r, [t]: [] })); toast('danger', e.message); });
  }, [toast]);
  useEffect(() => { loadOptions(); Object.keys(TABS).forEach(load); }, [loadOptions, load]);

  const def = TABS[tab] || TABS.section; // (the Disable Alert Permanently tab has no table)
  const columns = [
    {
      key: 'edit', label: 'Edit', sortable: false, filter: false, className: 'text-center',
      render: (r) => (
        <button type="button" className="btn btn-sm btn-outline-primary" aria-label={`Edit ${def.label} ${r.id}`} onClick={() => setEditing({ row: r })} disabled={!options}>
          <i className="bi bi-pencil" />
        </button>
      ),
    },
    ...def.fields.filter((f) => f.table).map((f) => ({
      key: f.key,
      label: f.label,
      filter: f.type === 'appCode' || f.type === 'flag' ? 'select' : 'text',
      className: f.type === 'textarea' ? 'wrap-cell' : f.type === 'flag' ? 'text-center' : undefined,
      filterValue: (r) => (f.type === 'flag' ? yesNo(r[f.key]) : show(r[f.key])),
      render: (r) => (f.type === 'flag'
        ? <span className={`badge ${Number(r[f.key]) === 1 ? 'text-bg-success' : 'text-bg-secondary'}`}>{yesNo(r[f.key])}</span>
        : <span className={f.type === 'textarea' ? 'text-break' : ''}>{show(r[f.key])}</span>),
    })),
  ];

  return (
    <div className="card">
      <Tabs
        tabs={[
          { key: 'disable', label: 'Disable Alert Permanently', icon: 'bi-slash-circle' },
          ...Object.entries(TABS).map(([key, t]) => ({ key, label: t.label, count: rows[key] ? rows[key].length : undefined })),
        ]}
        active={tab}
        onChange={setTab}
      />
      {tab === 'disable' ? <AlertDisablePanel /> : (
      <DataTable
        key={tab}
        columns={columns}
        rows={rows[tab] || []}
        loading={rows[tab] === null}
        emptyText={`No ${def.label} records yet`}
        toolbar={
          <div className="d-flex flex-wrap gap-2">
            <button type="button" className="btn btn-sm btn-primary text-nowrap" onClick={() => setEditing({ row: null })} disabled={!options}>
              <i className="bi bi-plus-circle me-1" />Add {def.label}
            </button>
            {tab === 'section' && (
              <>
                <button type="button" className="btn btn-sm btn-outline-success text-nowrap" onClick={() => fileInput.current && fileInput.current.click()} disabled={!options}
                  title="An Excel sheet (.xlsx) with the columns App Code, Config Header, Key and Value">
                  <i className="bi bi-file-earmark-excel me-1" />Upload Excel
                </button>
                <input ref={fileInput} type="file" hidden accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                  onChange={(ev) => { uploadExcel(ev.target.files[0]); ev.target.value = ''; }} />
                <button type="button" className="btn btn-sm btn-outline-secondary text-nowrap" title="Empty sheet with the right columns"
                  onClick={() => api.download('/alert-config/section/template', 'Config_Section_Template.xlsx').catch((e) => toast('danger', e.message))}>
                  <i className="bi bi-download me-1" />Template
                </button>
              </>
            )}
          </div>
        }
      />
      )}
      {editing && options && !editing.row && tab === 'section' && (
        <SectionAddModal options={options} imported={editing.imported} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load('section'); }} />
      )}
      {editing && options && (editing.row || tab !== 'section') && (
        <EditPanel tab={tab} row={editing.row} options={options} onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); load(tab); if (tab === 'hostgroup') loadOptions(); }} />
      )}
    </div>
  );
}
