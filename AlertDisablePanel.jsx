import { useEffect, useState } from 'react';
import { cbgmApi as api } from '../../api/client';
import SearchableSelect from '../../components/SearchableSelect';
import ConfirmDialog from '../../components/ConfirmDialog';
import { useToast } from '../../components/Toast';
import { typeText } from '../../utils';

/*
 * Admin > Alert Config > Disable Alert Permanently (API /api/cbgm/alert-disable, routes/cbgm/alertDisable.js).
 * App Code -> Alert Type -> Alert Level -> Criteria ID, active alerts only (alert_criteria.requiresnocupdate = 1).
 * Submit (after a confirm pop-up) sets requiresnocupdate = 0 straight away. An alert with an Alert Enable/Disable
 * request in Queue is refused (that request would switch it on again).
 */

// A list from the API once `ready` ([] when not); null while loading
function useList(url, ready, reload) {
  const [list, setList] = useState([]);
  useEffect(() => {
    if (!ready) return setList([]);
    let current = true;
    setList(null);
    api.get(url).then((l) => current && setList(l)).catch(() => current && setList([]));
    return () => { current = false; };
  }, [url, ready, reload]);
  return list;
}

const EMPTY = { appCode: '', alertType: '', alertLevel: '', uid: '' };
const placeholder = (list, label, ready = true, before = '') => (!ready ? `Select ${before} first` : list === null ? 'Loading...' : list.length ? `Select ${label}...` : `No active ${label}s`);
const show = (v) => (v === null || v === undefined || v === '' ? '—' : String(v));

export default function AlertDisablePanel() {
  const toast = useToast();
  const [sel, setSel] = useState(EMPTY);
  const [reload, setReload] = useState(0);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const q = (o) => new URLSearchParams(o).toString();

  const appCodes = useList('/alert-disable/app-codes', true, reload);
  const types = useList(`/alert-disable/alert-types?${q({ appCode: sel.appCode })}`, !!sel.appCode, reload);
  const levels = useList(`/alert-disable/alert-levels?${q({ appCode: sel.appCode, alertType: sel.alertType })}`, !!sel.alertType, reload);
  const criteria = useList(`/alert-disable/criteria?${q({ appCode: sel.appCode, alertType: sel.alertType, alertLevel: sel.alertLevel })}`, !!sel.alertLevel, reload);
  const alert = (criteria || []).find((c) => c.uid === sel.uid);

  // Choosing a field clears the ones after it
  const ORDER = ['appCode', 'alertType', 'alertLevel', 'uid'];
  const choose = (key, value) => setSel((s) => {
    const next = { ...s, [key]: value };
    ORDER.slice(ORDER.indexOf(key) + 1).forEach((k) => { next[k] = ''; });
    return next;
  });
  // The only choice of a list is picked straight away
  useEffect(() => { if (Array.isArray(types) && types.length === 1 && !sel.alertType) choose('alertType', types[0]); }, [types]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (Array.isArray(levels) && levels.length === 1 && !sel.alertLevel) choose('alertLevel', levels[0]); }, [levels]); // eslint-disable-line react-hooks/exhaustive-deps

  const disable = async () => {
    setBusy(true);
    try {
      await api.post('/alert-disable', sel);
      toast('success', `Alert ${sel.uid} is disabled permanently.`);
      setConfirming(false);
      setSel(EMPTY);
      setReload((n) => n + 1);
    } catch (ex) {
      toast('danger', ex.message);
      setConfirming(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card-body p-4">
      <div className="alert alert-warning d-flex mb-4">
        <i className="bi bi-exclamation-triangle me-2" />
        <div>Disables the chosen alert straight away and without an end date (alert_criteria.requiresnocupdate = 0). Only active alerts are listed.</div>
      </div>
      <form className="row g-3" noValidate onSubmit={(e) => { e.preventDefault(); if (alert && !alert.queued) setConfirming(true); }}>
        <div className="col-md-6 col-xl-3">
          <label className="form-label fw-semibold" htmlFor="ad-app">App Code <span className="text-danger">*</span></label>
          <SearchableSelect id="ad-app" options={appCodes || []} value={sel.appCode} onChange={(v) => choose('appCode', v)} placeholder={placeholder(appCodes, 'App Code')} />
        </div>
        <div className="col-md-6 col-xl-3">
          <label className="form-label fw-semibold" htmlFor="ad-type">Alert Type <span className="text-danger">*</span></label>
          <SearchableSelect id="ad-type" options={(types || []).map((t) => ({ value: t, label: typeText(t) }))} value={sel.alertType} onChange={(v) => choose('alertType', v)}
            placeholder={placeholder(types, 'Alert Type', !!sel.appCode, 'an App Code')} disabled={!sel.appCode || !types || !types.length} />
        </div>
        <div className="col-md-6 col-xl-3">
          <label className="form-label fw-semibold" htmlFor="ad-level">Alert Level <span className="text-danger">*</span></label>
          <SearchableSelect id="ad-level" options={levels || []} value={sel.alertLevel} onChange={(v) => choose('alertLevel', v)}
            placeholder={placeholder(levels, 'Alert Level', !!sel.alertType, 'an Alert Type')} disabled={!sel.alertType || !levels || !levels.length} />
        </div>
        <div className="col-md-6 col-xl-3">
          <label className="form-label fw-semibold" htmlFor="ad-uid">Criteria ID <span className="text-danger">*</span></label>
          <SearchableSelect id="ad-uid" wrap options={(criteria || []).map((c) => c.uid)} value={sel.uid} onChange={(v) => choose('uid', v)}
            placeholder={placeholder(criteria, 'Criteria ID', !!sel.alertLevel, 'an Alert Level')} disabled={!sel.alertLevel || !criteria || !criteria.length} />
        </div>

        {alert && (
          <div className="col-12">
            {alert.queued > 0 && (
              <div className="alert alert-danger mb-2">
                <i className="bi bi-x-octagon me-2" />
                This alert has {alert.queued} Alert Enable/Disable request{alert.queued === 1 ? '' : 's'} in Queue, which would switch it on again.
                Cancel {alert.queued === 1 ? 'it' : 'them'} first (Alert Management &gt; Request Status).
              </div>
            )}
            <div className="small text-body-secondary">
              Service: <span className="text-body">{show(alert.description)}</span>
              <span className="mx-2">|</span>SOP ID: <span className="text-body">{show(alert.sop_id)}</span>
              <span className="mx-2">|</span>Status: <span className="badge text-bg-success">Active</span>
            </div>
          </div>
        )}

        <div className="col-12 d-flex gap-2 pt-2">
          <button type="submit" className="btn btn-danger px-4" disabled={!alert || alert.queued > 0}>
            <i className="bi bi-slash-circle me-1" />Submit
          </button>
          <button type="button" className="btn btn-outline-secondary" onClick={() => setSel(EMPTY)} disabled={!sel.appCode}>Reset</button>
        </div>
      </form>

      <ConfirmDialog
        show={confirming}
        danger
        title="Disable alert permanently?"
        confirmLabel="Yes, disable"
        cancelLabel="No"
        busy={busy}
        onConfirm={disable}
        onClose={() => setConfirming(false)}
      >
        {confirming && alert && (
          <>
            <p className="mb-2">Disable this alert permanently?</p>
            <div className="table-responsive">
              <table className="table table-bordered table-sm align-middle mb-3 review-table">
                <tbody>
                  {[['App Code', sel.appCode], ['Alert Type', typeText(sel.alertType)], ['Alert Level', sel.alertLevel], ['Criteria ID', alert.uid],
                    ['Service', show(alert.description)], ['SOP ID', show(alert.sop_id)]].map(([k, v]) => (
                    <tr key={k}><th className="text-nowrap bg-body-tertiary" style={{ width: '35%' }}>{k}</th><td className="text-break">{v}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="small text-body-secondary mb-0">It is switched off straight away and stays off until it is enabled again (for example with an Alert Enable request).</p>
          </>
        )}
      </ConfirmDialog>
    </div>
  );
}
