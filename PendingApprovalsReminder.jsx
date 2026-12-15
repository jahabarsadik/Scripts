import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { cbgmApi as api } from '../api/client';
import { useAuth } from '../context/AuthContext';
import Modal from './Modal';

/*
 * CBGM (also in the SRE module for CBGM users, e.g. a Tier-2 Checker who signs in through /SRE): once per sign-in, when the user has requests waiting on My Approval, a pop-up lists them (per type) with a link
 * to My Approval (each type opens its tab). "Once per sign-in": login() stamps a new sign-in id (localStorage); the
 * pop-up remembers the id it was shown for, so page changes, session renewals and new tabs do not show it again,
 * and the next sign-in does.
 */

const SIGN_IN_KEY = 'signInId'; // written by AuthContext login()
const SHOWN_KEY = 'cbgmApprovalReminderShown';
const read = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k, v) => { try { localStorage.setItem(k, v); } catch { /* private window: shown again next time */ } };

// My Approval tabs (keys as in MyApprovalsPage)
const TYPES = [
  { key: 'onboarding', label: 'Alert Onboarding Approval', icon: 'bi-plus-circle' },
  { key: 'threshold', label: 'Update Threshold Approval', icon: 'bi-sliders' },
  { key: 'blackout', label: 'Application Blackout Approval', icon: 'bi-moon-stars' },
  { key: 'sop', label: 'Update SOP ID Approval', icon: 'bi-journal-text' },
  { key: 'tier2', label: 'Tier-2 Journey Approval', icon: 'bi-signpost-split' },
];

// cbgmUser: the CBGM profile (given in the SRE module); myApprovals: where My Approval is ('/CBGM/my-approvals' or
// '/SRE/cbgm/my-approvals')
export default function PendingApprovalsReminder({ cbgmUser, myApprovals = '/CBGM/my-approvals' }) {
  const auth = useAuth();
  const user = cbgmUser || auth.user;
  const navigate = useNavigate();
  const [pending, setPending] = useState(null); // [{ key, label, icon, count }] when the pop-up is shown

  useEffect(() => {
    if (!user || user.cbgm_role === 'VIEWER') return undefined; // CBGM role VIEWER: no My Approval (nothing is asked)
    // A session from before this feature (no sign-in id yet): start one, so it is shown once
    let signIn = read(SIGN_IN_KEY);
    if (!signIn) { signIn = `${Date.now()}`; write(SIGN_IN_KEY, signIn); }
    const shownFor = `${signIn}:${user.username}`;
    if (read(SHOWN_KEY) === shownFor) return undefined;
    let current = true;
    api.get('/my-approvals')
      .then((d) => {
        if (!current) return;
        write(SHOWN_KEY, shownFor); // checked for this sign-in, whatever the result
        const list = TYPES.map((t) => ({ ...t, count: Array.isArray(d[t.key]) ? d[t.key].length : 0 })).filter((t) => t.count > 0);
        if (list.length) setPending(list);
      })
      .catch(() => {}); // no pop-up when the list cannot be read; tried again on the next page
    return () => { current = false; };
  }, [user]);

  if (!pending) return null;
  const total = pending.reduce((n, t) => n + t.count, 0);
  const open = (tab) => {
    setPending(null);
    navigate(`${myApprovals}${tab ? `?tab=${tab}` : ''}`);
  };

  return (
    <Modal
      show
      redHeader
      size="md"
      title="Approval Pending"
      onClose={() => setPending(null)}
      footer={
        <>
          <button type="button" className="btn btn-outline-secondary" onClick={() => setPending(null)}>Later</button>
          <button type="button" className="btn btn-primary" onClick={() => open(pending.length === 1 ? pending[0].key : '')}>
            <i className="bi bi-check2-square me-1" />Go to My Approval
          </button>
        </>
      }
    >
      <p className="mb-3">
        You have <strong>{total}</strong> request{total === 1 ? '' : 's'} waiting for your approval:
      </p>
      <div className="list-group">
        {pending.map((t) => (
          <button key={t.key} type="button" className="list-group-item list-group-item-action d-flex align-items-center gap-2" onClick={() => open(t.key)}>
            <i className={`bi ${t.icon} text-danger`} />
            <span className="fw-semibold">{t.label}</span>
            <span className="badge rounded-pill text-bg-danger ms-auto">{t.count}</span>
            <i className="bi bi-chevron-right text-body-secondary" />
          </button>
        ))}
      </div>
    </Modal>
  );
}
