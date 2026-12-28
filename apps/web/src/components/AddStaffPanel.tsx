// =============================================================================
// COPE Web — Add a staff member (Admin → Users)
// The account is created with a temporary password that is emailed to the
// person; they must change it at first sign-in. The administrator never sees
// the password.
// =============================================================================

import { useState } from 'react';
import { api } from '../services/api.js';

// Must match the roles the API accepts (apps/api/src/routes/admin/index.ts).
export const STAFF_ROLE_OPTIONS = [
  { id: 'psychiatrist', label: 'Psychiatrist' },
  { id: 'psychologist', label: 'Psychologist' },
  { id: 'gp', label: 'General practitioner' },
  { id: 'nurse', label: 'Nurse' },
  { id: 'care_coordinator', label: 'Care coordinator' },
  { id: 'researcher', label: 'Researcher' },
  { id: 'admin', label: 'Administrator' },
] as const;

type StaffRole = (typeof STAFF_ROLE_OPTIONS)[number]['id'];

interface AddStaffPanelProps {
  token: string | null;
  onCreated: (summary: { email: string; name: string }) => void;
  onCancel: () => void;
}

const EMPTY = { first_name: '', last_name: '', email: '', role: '' as StaffRole | '', title: '', npi: '' };

const fieldStyle = {
  padding: '8px 10px', background: 'var(--glass-01)', border: '1px solid var(--border2)',
  borderRadius: 6, fontSize: 'var(--text-base)', color: 'var(--text-primary)',
} as const;
const labelStyle = {
  display: 'flex', flexDirection: 'column', gap: 4,
  fontSize: 'var(--text-sm)', color: 'var(--text-secondary)',
} as const;

export function AddStaffPanel({ token, onCreated, onCancel }: AddStaffPanelProps) {
  const [form, setForm] = useState(EMPTY);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (key: keyof typeof EMPTY) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setForm((prev) => ({ ...prev, [key]: e.target.value }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || saving) return;
    const firstName = form.first_name.trim();
    const lastName = form.last_name.trim();
    const email = form.email.trim();
    if (!firstName || !lastName || !email || !form.role) {
      setError('First name, last name, email and role are required.');
      return;
    }
    const title = form.title.trim();
    const npi = form.npi.trim();
    try {
      setSaving(true);
      setError(null);
      await api.post('/admin/users', {
        first_name: firstName,
        last_name: lastName,
        email,
        role: form.role,
        ...(title ? { title } : {}),
        ...(npi ? { npi } : {}),
      }, token);
      onCreated({ email, name: `${firstName} ${lastName}` });
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : 'The account could not be created.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} className="panel" style={{ padding: 20, marginBottom: 16 }} data-testid="add-staff-panel">
      <h3 style={{ margin: 0, fontSize: 'var(--text-md)', fontWeight: 700, color: 'var(--text-primary)' }}>
        Add staff member
      </h3>
      <p style={{ margin: '4px 0 14px', fontSize: 'var(--text-sm)', color: 'var(--text-secondary)' }}>
        COPE emails a temporary password to this address. They must set their own password the first
        time they sign in. If the email cannot be sent, no account is created.
      </p>

      {error && (
        <div role="alert" style={{ padding: 12, background: 'var(--critical-bg)', border: '1px solid var(--critical-border)', borderRadius: 8, marginBottom: 14, color: 'var(--critical)', fontSize: 'var(--text-sm)' }}>
          {error}
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12, marginBottom: 14 }}>
        <label style={labelStyle}>
          First name
          <input type="text" required maxLength={100} value={form.first_name} onChange={set('first_name')} style={fieldStyle} />
        </label>
        <label style={labelStyle}>
          Last name
          <input type="text" required maxLength={100} value={form.last_name} onChange={set('last_name')} style={fieldStyle} />
        </label>
        <label style={labelStyle}>
          Work email
          <input type="email" required maxLength={254} value={form.email} onChange={set('email')} style={fieldStyle} />
        </label>
        <label style={labelStyle}>
          Role
          <select required value={form.role} onChange={set('role')} style={fieldStyle}>
            <option value="">Select a role</option>
            {STAFF_ROLE_OPTIONS.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
          </select>
        </label>
        <label style={labelStyle}>
          Title (optional)
          <input type="text" maxLength={100} value={form.title} onChange={set('title')} style={fieldStyle} />
        </label>
        <label style={labelStyle}>
          NPI (optional)
          <input type="text" maxLength={20} value={form.npi} onChange={set('npi')} style={fieldStyle} />
        </label>
      </div>

      {form.role === 'admin' && (
        <p role="note" style={{ margin: '0 0 14px', fontSize: 'var(--text-sm)', color: 'var(--warning)' }}>
          Administrators can see every patient in the organisation, manage staff accounts and read the audit log.
        </p>
      )}

      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
        <button type="button" onClick={onCancel} disabled={saving}
          style={{ padding: '8px 16px', background: 'var(--glass-01)', border: '1px solid var(--border2)', borderRadius: 8, fontSize: 'var(--text-base)', cursor: 'pointer', color: 'var(--text-secondary)' }}>
          Cancel
        </button>
        <button type="submit" disabled={saving}
          style={{ padding: '8px 16px', background: 'var(--safe)', color: '#fff', border: 'none', borderRadius: 8, fontSize: 'var(--text-base)', fontWeight: 600, cursor: saving ? 'not-allowed' : 'pointer', opacity: saving ? 0.6 : 1 }}>
          {saving ? 'Creating…' : 'Create account and send email'}
        </button>
      </div>
    </form>
  );
}
