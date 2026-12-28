// @vitest-environment jsdom
// =============================================================================
// COPE Web — AdminPage Wave 0.2 Truthfulness tests (P0-W2-01, P0-W2-02, P0-W2-03)
// =============================================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const navigate = vi.hoisted(() => vi.fn());
vi.mock('react-router-dom', () => ({ useNavigate: () => navigate }));
vi.mock('../components/ui/Icon.js', () => ({ Icon: () => null }));

const api = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  patch: vi.fn(),
}));
vi.mock('../services/api.js', () => ({ api }));

const auth = vi.hoisted(() => ({
  accessToken: 'token-admin',
  role: 'admin' as string | null,
}));
vi.mock('../stores/auth.js', () => ({
  useAuthStore: (select: (s: typeof auth) => unknown) => select(auth),
}));

const theme = vi.hoisted(() => ({ paletteId: 'obsidian-gold' }));
const themeActions = vi.hoisted(() => ({ setPalette: vi.fn() }));
vi.mock('../stores/theme.js', () => ({
  useThemeStore: (select: (s: typeof theme) => unknown) => select(theme),
  themeActions,
}));

import { AdminPage } from './AdminPage.js';

const sampleUsers = [
  {
    id: 'user-1',
    email: 'dr.patel@cope.test',
    first_name: 'Priya',
    last_name: 'Patel',
    title: 'MD',
    role: 'psychiatrist',
    npi: '1234567890',
    is_active: true,
    mfa_enabled: true,
    last_login_at: '2026-12-28T05:00:00Z',
    created_at: '2026-01-01T00:00:00Z',
    patients_assigned: 12,
  },
  {
    id: 'user-2',
    email: 'admin@cope.test',
    first_name: 'Alex',
    last_name: 'Morgan',
    title: null,
    role: 'admin',
    npi: null,
    is_active: true,
    mfa_enabled: false,
    last_login_at: null,
    created_at: '2026-01-01T00:00:00Z',
    patients_assigned: 0,
  },
];

beforeEach(() => {
  auth.accessToken = 'token-admin';
  auth.role = 'admin';
  navigate.mockReset();
  api.post.mockReset().mockResolvedValue({});
  api.patch.mockReset().mockResolvedValue({});
  api.get.mockReset().mockImplementation((path: string) => {
    if (path === '/admin/stats') {
      return Promise.resolve({
        patients: { total: 10, active: 9, crisis: 1 },
        clinicians: { total: 2, active: 2, admins: 1 },
        alerts: { critical: 1, warning: 2, total: 3 },
        audit: { total: 25, phi_access: 8, errors: 0 },
      });
    }
    if (path.startsWith('/admin/audit-log')) {
      return Promise.resolve({ items: [], total: 0, page: 1, has_next: false });
    }
    if (path.startsWith('/admin/users')) {
      return Promise.resolve({ items: sampleUsers, total: sampleUsers.length, page: 1, has_next: false });
    }
    return Promise.resolve({});
  });
});

afterEach(cleanup);

describe('AdminPage — Wave 0.2 truthfulness', () => {
  it('blocks non-admin users with AccessDenied', () => {
    auth.role = 'clinician';
    render(<AdminPage />);
    expect(screen.getByTestId('access-denied')).toBeTruthy();
    expect(screen.queryByTestId('admin-page')).toBeNull();
  });

  it('P0-W2-01: shows an honest not-configured FHIR state without mock health systems', async () => {
    render(<AdminPage />);
    fireEvent.click(screen.getByTestId('admin-tab-fhir'));

    expect(screen.getByTestId('fhir-not-configured')).toBeTruthy();
    expect(screen.getByText(/No external FHIR endpoints configured/i)).toBeTruthy();
    expect(screen.getByText('Not Configured')).toBeTruthy();

    const text = document.body.textContent ?? '';
    for (const forbidden of [
      'Memorial Hermann',
      'Geisinger',
      'Cleveland Clinic',
      'fhir.memorial.org',
      'cerner.com',
      'fhir.ccf.org',
    ]) {
      expect(text).not.toContain(forbidden);
    }

    expect(screen.queryByRole('button', { name: /add endpoint/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /sync now/i })).toBeNull();
  });

  it('P0-W2-02: states only implemented security controls without hardcoded unimplemented claims', () => {
    render(<AdminPage />);
    fireEvent.click(screen.getByTestId('admin-tab-security'));

    const text = document.body.textContent ?? '';
    expect(text).toContain('TOTP');
    expect(text).toContain('8-character minimum');
    expect(text).toContain('bcrypt');
    expect(text).toContain('AES-256-GCM');

    for (const forbidden of [
      'FIDO2',
      'WebAuthn',
      '14 char',
      '90-day rotation',
      '15 minutes idle',
      '8 hours maximum',
      '5 attempts',
      'Enforced for all users',
      'Break-glass',
    ]) {
      expect(text).not.toContain(forbidden);
    }
  });

  it('P0-W2-03: removes LDAP import and hidden manual user creation, and wires Edit User to PATCH /admin/users/:id', async () => {
    render(<AdminPage />);
    fireEvent.click(screen.getByTestId('admin-tab-users'));

    await screen.findByText('Priya Patel');

    // Dead buttons removed/hidden
    expect(screen.queryByRole('button', { name: /ldap/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /add manual user/i })).toBeNull();

    // Open Edit User for Priya Patel
    const editButtons = screen.getAllByRole('button', { name: /^edit$/i });
    fireEvent.click(editButtons[0]!);

    expect(screen.getByTestId('edit-user-panel')).toBeTruthy();
    const firstNameInput = screen.getByLabelText<HTMLInputElement>(/first name/i);
    const titleInput = screen.getByLabelText<HTMLInputElement>(/title/i);
    const activeCheckbox = screen.getByLabelText<HTMLInputElement>(/active account/i);

    expect(firstNameInput.value).toBe('Priya');
    expect(titleInput.value).toBe('MD');
    expect(activeCheckbox.checked).toBe(true);

    fireEvent.change(firstNameInput, { target: { value: 'Priya-Ann' } });
    fireEvent.change(titleInput, { target: { value: 'MD, PhD' } });
    fireEvent.click(activeCheckbox);
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(() => {
      expect(api.patch).toHaveBeenCalledWith(
        '/admin/users/user-1',
        {
          first_name: 'Priya-Ann',
          last_name: 'Patel',
          title: 'MD, PhD',
          is_active: false,
        },
        'token-admin',
      );
    });

    await waitFor(() => {
      expect(screen.queryByTestId('edit-user-panel')).toBeNull();
    });
  });

  it('P0-W2-03: shows API errors when Edit User fails without closing the editor', async () => {
    api.patch.mockRejectedValueOnce(new Error('Cannot deactivate your own account'));

    render(<AdminPage />);
    fireEvent.click(screen.getByTestId('admin-tab-users'));
    await screen.findByText('Alex Morgan');

    const editButtons = screen.getAllByRole('button', { name: /^edit$/i });
    fireEvent.click(editButtons[1]!);

    fireEvent.click(screen.getByLabelText(/active account/i));
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Cannot deactivate your own account');
    expect(screen.getByTestId('edit-user-panel')).toBeTruthy();
  });

  it('P0-W2-03: removes dead Edit buttons from Roles & RBAC cards', async () => {
    render(<AdminPage />);
    fireEvent.click(screen.getByTestId('admin-tab-roles'));

    await screen.findByText('System Administrator');
    expect(screen.queryByRole('button', { name: /^edit$/i })).toBeNull();
  });

  // Audit B-02: there was no way to add a staff member.
  it('P0-W5-08: adds a staff member through POST /admin/users and says what happens next', async () => {
    render(<AdminPage />);
    fireEvent.click(screen.getByTestId('admin-tab-users'));
    await screen.findByText('Priya Patel');

    fireEvent.click(screen.getByTestId('add-staff-btn'));
    const panel = screen.getByTestId('add-staff-panel');
    expect(panel.textContent).toContain('temporary password');

    fireEvent.change(screen.getByLabelText('First name'), { target: { value: ' Nia ' } });
    fireEvent.change(screen.getByLabelText('Last name'), { target: { value: 'Okafor' } });
    fireEvent.change(screen.getByLabelText('Work email'), { target: { value: 'nia@cope.test' } });
    fireEvent.change(screen.getByLabelText('Role'), { target: { value: 'nurse' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create account and send email' }));

    await waitFor(() => expect(api.post).toHaveBeenCalledWith(
      '/admin/users',
      { first_name: 'Nia', last_name: 'Okafor', email: 'nia@cope.test', role: 'nurse' },
      'token-admin',
    ));
    const notice = await screen.findByTestId('staff-created-notice');
    expect(notice.textContent).toContain('nia@cope.test');
    expect(screen.queryByTestId('add-staff-panel')).toBeNull();
  });

  it('P0-W5-08: keeps the form open and shows the reason when the account cannot be created', async () => {
    api.post.mockRejectedValueOnce(new Error('A user with this email already exists'));
    render(<AdminPage />);
    fireEvent.click(screen.getByTestId('admin-tab-users'));
    await screen.findByText('Priya Patel');
    fireEvent.click(screen.getByTestId('add-staff-btn'));
    fireEvent.change(screen.getByLabelText('First name'), { target: { value: 'Nia' } });
    fireEvent.change(screen.getByLabelText('Last name'), { target: { value: 'Okafor' } });
    fireEvent.change(screen.getByLabelText('Work email'), { target: { value: 'dr.patel@cope.test' } });
    fireEvent.change(screen.getByLabelText('Role'), { target: { value: 'psychiatrist' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create account and send email' }));

    expect((await screen.findByRole('alert')).textContent).toContain('already exists');
    expect(screen.getByTestId('add-staff-panel')).toBeTruthy();
    expect(screen.queryByTestId('staff-created-notice')).toBeNull();
  });
});
