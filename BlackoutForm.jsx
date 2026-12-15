import { useEffect, useState } from 'react';
import { cbgmApi as api } from '../../api/client';
import SearchableSelect from '../../components/SearchableSelect';
import { useToast } from '../../components/Toast';
import BlackoutWindowFields, { windowErrors } from './BlackoutWindowFields';

const emptyForm = { appCode: '', sreLeadId: '', startDate: '', endDate: '', reason: '' };
const MAX_REASON = 2000;

/**
 * CBGM Application Blackout: App Code (alert_criteria) -> SRE Lead (cbgm_sre_lead_apps for the App Code, not me)
 * -> category / country rule (pm_app_codes) -> start / end time (SGT) and reason.
 * Submit saves a request (cbgm_app_blackout_request) and emails the SRE Lead; once they approve it on My Approval
 * the window is added to maintenance_window. The requester follows it on My Request.
 */
export default function BlackoutForm() {
  const [appCodes, setAppCodes] = useState(null);
  const [form, setForm] = useState(emptyForm);
  const [info, setInfo] = useState(null); // app-info for the chosen App Code; 'loading' while fetching
  const [leads, setLeads] = useState(null); // SRE Leads of the chosen App Code [{ value, label }]; null = loading
  const [errors, setErrors] = useState({});
  const toast = useToast();
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api.get('/blackout/app-codes').then(setAppCodes).catch(() => setAppCodes([]));
  }, []);

  useEffect(() => {
    if (!form.appCode) return setInfo(null);
    let current = true;
    setInfo('loading');
    api.get(`/blackout/app-info?${new URLSearchParams({ appCode: form.appCode })}`)
      .then((i) => current && setInfo(i))
      .catch((e) => current && setInfo({ error: e.message }));
    return () => { current = false; };
  }, [form.appCode]);

  // SRE Leads of the chosen App Code (cbgm_sre_lead_apps); the only one is chosen straight away
  useEffect(() => {
    if (!form.appCode) return setLeads(null);
    let current = true;
    setLeads(null);
    api.get(`/blackout/sre-leads?${new URLSearchParams({ appCode: form.appCode })}`)
      .then((l) => {
        if (!current) return;
        setLeads(l);
        if (l.length === 1) setForm((f) => (f.sreLeadId ? f : { ...f, sreLeadId: l[0].value }));
      })
      .catch(() => current && setLeads([]));
    return () => { current = false; };
  }, [form.appCode]);

  const set = (key, value) => {
    setForm((f) => (key === 'appCode' ? { ...emptyForm, appCode: value } : { ...f, [key]: value }));
    setErrors((e) => ({ ...e, [key]: undefined }));
  };

  const ready = info && info !== 'loading' && !info.error && info.category;
  const noLeads = Array.isArray(leads) && !leads.length;

  const submit = async (e) => {
    e.preventDefault();
    const err = form.appCode ? windowErrors(info, form) : { appCode: 'Select an App Code' };
    if (!form.reason.trim()) err.reason = 'Enter the reason';
    if (form.appCode && !form.sreLeadId) err.sreLeadId = 'Select the SRE Lead';
    setErrors(err);
    if (Object.keys(err).length) return;
    setSaving(true);
    try {
      const r = await api.post('/blackout', form);
      toast('success', `Blackout request for ${form.appCode} (${form.startDate} to ${form.endDate} SGT) was sent to ${r.sreLead} for approval.`);
      setForm(emptyForm);
    } catch (ex) {
      setErrors(ex.errors || {});
      toast('danger', ex.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="card">
      <div className="card-body p-4">
        <form className="row g-3" onSubmit={submit} noValidate>
          <div className="col-md-6">
            <label className="form-label fw-semibold" htmlFor="bo-app-code">App Code <span className="text-danger">*</span></label>
            <SearchableSelect
              id="bo-app-code"
              options={appCodes || []}
              value={form.appCode}
              onChange={(v) => set('appCode', v)}
              placeholder={appCodes === null ? 'Loading...' : appCodes.length ? 'Select App Code...' : 'No App Codes found'}
              invalid={!!errors.appCode}
            />
            {errors.appCode ? (
              <div className="invalid-feedback d-block">{errors.appCode}</div>
            ) : (
              appCodes && !appCodes.length && <div className="form-text text-danger">No App Codes are assigned to you. Contact CBGM Support Team to assign application to you</div>
            )}
          </div>

          {/* SRE Lead who approves the blackout (cbgm_sre_lead_apps for the App Code; you are left out) */}
          <div className="col-md-6">
            <label className="form-label fw-semibold" htmlFor="bo-sre-lead">SRE Lead <span className="text-danger">*</span></label>
            <SearchableSelect
              id="bo-sre-lead"
              options={leads || []}
              value={form.sreLeadId}
              onChange={(v) => set('sreLeadId', v)}
              placeholder={!form.appCode ? 'Select an App Code first' : leads === null ? 'Loading...' : leads.length ? 'Select SRE Lead...' : 'No SRE Lead for this App Code'}
              disabled={!form.appCode || !leads || !leads.length}
              invalid={!!errors.sreLeadId}
            />
            {errors.sreLeadId ? (
              <div className="invalid-feedback d-block">{errors.sreLeadId}</div>
            ) : noLeads ? (
              <div className="form-text text-danger">{form.appCode} has no other SRE Lead to approve it. Contact CBGM Support Team to add one (Manage SRE Leads).</div>
            ) : (
              form.appCode && <div className="form-text">The SRE Lead approves the request under My Approval.</div>
            )}
          </div>

          {form.appCode && (
            <div className="col-12">
              {info === 'loading' && <div className="text-body-secondary small"><span className="spinner-border spinner-border-sm me-2" />Checking the application category...</div>}
              {info && info.error && <div className="alert alert-danger mb-0">{info.error}</div>}
              {info && info !== 'loading' && !info.error && !info.category && (
                <div className="alert alert-warning mb-0">
                  <i className="bi bi-exclamation-triangle me-2" />
                  {info.noAccess
                    ? `You do not have access to ${form.appCode}. Contact CBGM Support Team to assign application to you`
                    : info.found
                    ? `${form.appCode} has no application category (1-4) in pm_app_codes, so a blackout window cannot be booked.`
                    : `${form.appCode} is not set up in pm_app_codes, so its category is unknown and a blackout window cannot be booked.`}
                </div>
              )}
              {ready && (
                <div className="alert alert-info blackout-rule mb-0">
                  <i className="bi bi-info-circle me-2" />
                  <div>
                    <div className="fw-semibold">{info.message[0]}</div>
                    <div>{info.message[1]}</div>
                  </div>
                </div>
              )}
            </div>
          )}

          {ready && (
            <>
              <BlackoutWindowFields idPrefix="bo" info={info} values={form} onChange={set} errors={errors} />
              <div className="col-12">
                <label className="form-label fw-semibold" htmlFor="bo-reason">Reason for Blackout/Maintenance Window <span className="text-danger">*</span></label>
                <textarea
                  id="bo-reason"
                  className={`form-control ${errors.reason ? 'is-invalid' : ''}`}
                  rows={4}
                  maxLength={MAX_REASON}
                  value={form.reason}
                  onChange={(e) => set('reason', e.target.value)}
                  placeholder="e.g. OS/DB patching for this CR"
                />
                {errors.reason ? <div className="invalid-feedback">{errors.reason}</div> : <div className="form-text">{form.reason.length}/{MAX_REASON}</div>}
              </div>
            </>
          )}

          <div className="col-12 d-flex gap-2 pt-2">
            <button type="submit" className="btn btn-primary px-4" disabled={saving || !ready || noLeads}>
              {saving ? <span className="spinner-border spinner-border-sm me-1" /> : <i className="bi bi-send me-1" />}
              Submit
            </button>
            <button type="button" className="btn btn-outline-secondary" disabled={saving} onClick={() => { setForm(emptyForm); setErrors({}); }}>
              Reset
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
