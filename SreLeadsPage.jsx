import { useCallback, useEffect, useState } from 'react';
import { cbgmApi as api } from '../../api/client';
import DataTable from '../../components/DataTable';
import Modal from '../../components/Modal';
import MultiSelect from '../../components/MultiSelect';
import { useToast } from '../../components/Toast';
import UserFormModal from './UserFormModal';
import PersonCell from '../../components/PersonCell';
import SearchableSelect from '../../components/SearchableSelect';

const leadLabel = (u) => (u.name && u.name !== u.id ? `${u.name} (${u.id})` : u.id);

/**
 * CBGM Admin > Manage SRE Leads: a table of App Codes (config_service_threshold) and their SRE Lead(s) from the
 * `user` table (LOGINID). Edit opens a popup: App Code (read-only) and the SRE Lead(s). Saved in cbgm_sre_lead_apps.
 * New App Code: the same popup with an App Code to choose (pm_app_codes valid_id = 1, not yet with an SRE Lead).
 */
export default function SreLeadsPage() {
  const toast = useToast();
  const [apps, setApps] = useState([]); // [{ app_code, leads: [{ id, name }] }]
  const [users, setUsers] = useState([]); // [{ id, name }] active users only
  const [loading, setLoading] = useState(true);
  const [appCode, setAppCode] = useState(''); // App Code in the Edit popup ('' = popup closed)
  const [leads, setLeads] = useState([]);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [creating, setCreating] = useState(false); // Create User popup
  const [isNew, setIsNew] = useState(false); // popup opened by New App Code
  const [newCodes, setNewCodes] = useState(null); // App Codes for New App Code (null = loading)
  const [newCode, setNewCode] = useState('');

  const load = useCallback(() => {
    setLoading(true);
    return Promise.all([api.get('/sre-leads'), api.get('/sre-leads/users')])
      .then(([a, u]) => { setApps(a.map((x) => ({ ...x, id: x.app_code }))); setUsers(u); }) // id = App Code (table row key)
      .catch((e) => toast('danger', e.message))
      .finally(() => setLoading(false));
  }, [toast]);
  useEffect(() => { load(); }, [load]);
  // Fresh active-user list each time the popup opens: a user created or activated in User Management since the page
  // loaded (or on the other server behind GTM) shows in the SRE Lead(s) dropdown without reloading the page
  const refreshUsers = () => api.get('/sre-leads/users').then(setUsers).catch(() => {});

  // Edit: open the popup with this App Code's current leads
  const edit = (code) => {
    setAppCode(code);
    setError('');
    refreshUsers();
    setLeads(((apps.find((a) => a.app_code === code) || {}).leads || []).map((l) => l.id));
  };
  // New App Code: choose an active App Code (pm_app_codes) and its SRE Lead(s)
  const openNew = () => {
    setIsNew(true);
    setNewCode('');
    setLeads([]);
    setError('');
    setNewCodes(null);
    refreshUsers();
    api.get('/sre-leads/app-codes').then(setNewCodes).catch((e) => { setNewCodes([]); toast('danger', e.message); });
  };
  const close = () => {
    if (saving) return;
    setIsNew(false);
    setAppCode('');
    setLeads([]);
    setError('');
  };

  const save = async () => {
    const code = isNew ? newCode : appCode;
    if (isNew && !code) return setError('Choose an App Code');
    if (!leads.length) return setError('Select at least one SRE Lead');
    setSaving(true);
    try {
      await api.put(`/sre-leads/${encodeURIComponent(code)}`, { leads });
      toast('success', `SRE Lead${leads.length === 1 ? '' : 's'} for ${code} saved.`);
      await load();
      setAppCode('');
      setIsNew(false);
    } catch (ex) {
      setError(ex.message);
      toast('danger', ex.message);
    } finally {
      setSaving(false);
    }
  };

  // Active users in the user table; a chosen lead that is no longer one still shows so it can be removed
  const userOptions = [
    ...users.map((u) => ({ value: u.id, label: leadLabel(u) })),
    ...leads.filter((id) => !users.some((u) => u.id === id)).map((id) => ({ value: id, label: `${id} – not an active user` })),
  ];
  const saved = (apps.find((a) => a.app_code === appCode) || {}).leads || [];
  const unchanged = !isNew && saved.length === leads.length && saved.every((l) => leads.includes(l.id));

  const columns = [
    { key: 'app_code', label: 'App Code', filter: 'select', render: (a) => <span className="fw-semibold">{a.app_code}</span> },
    {
      key: 'leads',
      label: 'SRE Lead(s)',
      sortable: false,
      filterValue: (a) => a.leads.map(leadLabel),
      render: (a) =>
        a.leads.length ? (
          <div className="d-flex flex-wrap gap-2">
            {a.leads.map((l) => <span key={l.id} className="badge text-bg-light border text-start fw-normal" style={{ fontSize: '.8rem' }}><PersonCell id={l.id} name={l.name} /></span>)}
          </div>
        ) : (
          <span className="badge text-bg-warning">Not assigned</span>
        ),
    },
    {
      key: 'actions',
      label: '',
      sortable: false,
      className: 'text-end text-nowrap',
      render: (a) => (
        <button type="button" className="btn btn-sm btn-outline-primary" onClick={() => edit(a.app_code)}>
          <i className="bi bi-pencil" /> Edit
        </button>
      ),
    },
  ];

  return (
    <>
      <div className="card">
        <DataTable
          columns={columns}
          rows={apps}
          loading={loading}
          emptyText="No App Codes in config_service_threshold"
          toolbar={
            <div className="d-flex gap-2">
              <button type="button" className="btn btn-sm btn-primary text-nowrap" onClick={openNew}>
                <i className="bi bi-plus-circle me-1" />New App Code
              </button>
              <button type="button" className="btn btn-sm btn-primary text-nowrap" onClick={() => setCreating(true)}>
                <i className="bi bi-person-plus me-1" />Create User
              </button>
            </div>
          }
        />
      </div>

      {/* Edit: App Code (read-only) and its SRE Lead(s); New App Code: App Code to choose */}
      <Modal
        show={!!appCode || isNew}
        title={isNew ? 'New App Code' : `Edit SRE Leads – ${appCode}`}
        redHeader
        onClose={close}
        footer={
          <>
            <button type="button" className="btn btn-outline-secondary" onClick={close} disabled={saving}>Cancel</button>
            <button type="button" className="btn btn-primary" onClick={save} disabled={saving || unchanged}>
              {saving ? <span className="spinner-border spinner-border-sm me-1" /> : <i className="bi bi-check2 me-1" />}Save SRE Leads
            </button>
          </>
        }
      >
        {(appCode || isNew) && (
          <form onSubmit={(e) => { e.preventDefault(); save(); }} noValidate>
            <div className="mb-3">
              <label className="form-label fw-semibold" htmlFor="sl-app">App Code{isNew && <span className="text-danger"> *</span>}</label>
              {isNew ? (
                <SearchableSelect
                  id="sl-app"
                  options={newCodes || []}
                  value={newCode}
                  onChange={(v) => { setNewCode(v); setError(''); }}
                  placeholder={newCodes === null ? 'Loading...' : newCodes.length ? 'Select App Code...' : 'Every active App Code already has an SRE Lead'}
                  disabled={!newCodes || !newCodes.length}
                  invalid={!!error && !newCode}
                />
              ) : (
                <input id="sl-app" className="form-control" value={appCode} readOnly disabled />
              )}
            </div>
            <label className="form-label fw-semibold" htmlFor="sl-leads">SRE Lead(s) <span className="text-danger">*</span></label>
            <MultiSelect
              id="sl-leads"
              options={userOptions}
              value={leads}
              onChange={(v) => { setLeads(v); setError(''); }}
              placeholder="Select SRE Leads..."
              invalid={!!error}
              noMatchText="No active user with this name or 1bank ID. Add them with Create User, or activate them in User Management."
            />
            {error && <div className="invalid-feedback d-block">{error}</div>}
          </form>
        )}
      </Modal>

      {/* New person for the SRE Lead list (same popup as User Management); the list reloads after saving */}
      <UserFormModal show={creating} user={null} onClose={() => setCreating(false)} onSaved={load} />
    </>
  );
}
