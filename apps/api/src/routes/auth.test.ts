// =============================================================================
// COPE API — Auth route integration tests (fastify.inject, no live services)
//
// The auth system is production-deployed and protected (.claude/rules/
// auth-system.md): these tests exercise it, they do not change it. A minimal
// Fastify instance registers only error-handler + jwt plugin + authRoutes;
// '@cope/db' is replaced by a stateful in-memory mock and the Resend-backed
// messaging service is stubbed. bcryptjs and otplib are REAL.
//
// Where a test documents defective current behavior it carries a FIXME and
// asserts what the code does today, not what it should do.
// =============================================================================

import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import bcrypt from 'bcryptjs';
import { generate, generateSecret } from 'otplib';

const db = vi.hoisted(() => {
  const IDS = {
    ORG: 'f46cc7e7-163a-4291-acc3-148044a5b232',
    CLINICIAN: '7c9e6679-7425-40de-944b-e07fc1f90ae7',
    MFA_CLINICIAN: '3f8e2a10-90bc-4c1d-8f4e-2b7a6d5c4e3f',
    PATIENT: '9b2fbb47-3c11-4d24-9d3b-6f1e8a7c5d21',
    DEMO_CLINICIAN: '5a6b7c8d-1234-4abc-9def-0123456789ab',
    ADMIN: '1d4c8b2e-6f3a-4e9d-b7c1-8a5f2e0d9c6b',
    MFA_ADMIN: '2e5d9c3f-7a4b-4f0e-8d2c-9b6a3f1e0d7c',
  } as const;

  interface ClinicianRow {
    id: string;
    organisation_id: string;
    email: string;
    first_name: string;
    last_name: string;
    title: string | null;
    role: string;
    npi: string | null;
    mfa_enabled: boolean;
    mfa_secret: string | null;
    password_hash: string | null;
    must_change_password: boolean;
  }
  interface PatientRow {
    id: string;
    organisation_id: string;
    email: string;
    first_name: string;
    last_name: string;
    date_of_birth: string;
    status: string;
    preferred_name: string | null;
    password_hash: string | null;
  }
  interface TokenRow {
    id: string;
    user_id: string;
    user_role: string;
    org_id: string | null;
    token_hash: string;
    revoked: boolean;
    expired: boolean;
  }

  const state = {
    clinicians: new Map<string, ClinicianRow>(), // keyed by email
    patients: new Map<string, PatientRow>(), // keyed by email
    tokens: new Map<string, TokenRow>(), // keyed by token_hash
    calls: [] as { text: string; values: unknown[] }[],
    nextTokenId: 1,
  };

  const reset = (): void => {
    state.clinicians.clear();
    state.patients.clear();
    state.tokens.clear();
    state.calls.length = 0;
    state.nextTokenId = 1;
  };

  const clinicianById = (id: string): ClinicianRow | undefined =>
    [...state.clinicians.values()].find((c) => c.id === id);
  const patientById = (id: string): PatientRow | undefined =>
    [...state.patients.values()].find((p) => p.id === id);

  function dispatch(text: string, values: unknown[]): Record<string, unknown>[] {
    // --- clinicians -----------------------------------------------------------
    if (/^SELECT .+ FROM clinicians WHERE email = \$/.test(text)) {
      const row = state.clinicians.get(values[0] as string);
      return row ? [{ ...row }] : [];
    }
    if (/^SELECT .+ FROM clinicians WHERE lower\(email\) = lower\(\$\)/.test(text)) {
      const row = state.clinicians.get((values[0] as string).toLowerCase());
      return row ? [{ id: row.id }] : [];
    }
    if (/^SELECT .+ FROM clinicians WHERE id = \$/.test(text)) {
      const row = clinicianById(values[0] as string);
      return row ? [{ ...row }] : [];
    }
    if (text.startsWith('INSERT INTO clinicians')) {
      const [orgId, email, firstName, lastName, passwordHash] =
        values as [string, string, string, string, string];
      state.clinicians.set(email, {
        id: IDS.DEMO_CLINICIAN,
        organisation_id: orgId,
        email,
        first_name: firstName,
        last_name: lastName,
        title: null,
        role: 'researcher',
        npi: null,
        mfa_enabled: false,
        mfa_secret: null,
        password_hash: passwordHash,
        must_change_password: true,
      });
      return [{ id: IDS.DEMO_CLINICIAN }];
    }
    if (text.includes('UPDATE clinicians SET last_login_at')) return [];
    if (text.includes('UPDATE clinicians SET password_hash')) {
      const row = clinicianById(values[1] as string);
      if (row) {
        row.password_hash = values[0] as string;
        row.must_change_password = false;
      }
      return [];
    }
    if (text.includes('UPDATE clinicians SET mfa_secret')) {
      const row = state.clinicians.get(values[1] as string);
      if (!row) return [];
      row.mfa_secret = values[0] as string;
      row.mfa_enabled = false;
      return [{ id: row.id }];
    }
    if (text.includes('UPDATE clinicians SET mfa_enabled = TRUE')) {
      const row = clinicianById(values[0] as string);
      if (row) row.mfa_enabled = true;
      return [];
    }
    // --- patients -------------------------------------------------------------
    if (/FROM patients WHERE email = \$/.test(text)) {
      const row = state.patients.get(values[0] as string);
      return row ? [{ ...row }] : [];
    }
    if (/FROM patients WHERE id = \$/.test(text)) {
      const row = patientById(values[0] as string);
      return row ? [{ ...row }] : [];
    }
    // --- refresh tokens (stateful — rotation chains) ---------------------------
    if (text.startsWith('INSERT INTO refresh_tokens')) {
      const [userId, role, orgId, tokenHash] = values as [string, string, string | null, string];
      state.tokens.set(tokenHash, {
        id: `token-row-${state.nextTokenId++}`,
        user_id: userId,
        user_role: role,
        org_id: orgId,
        token_hash: tokenHash,
        revoked: false,
        expired: false,
      });
      return [];
    }
    if (text.startsWith('SELECT') && text.includes('FROM refresh_tokens WHERE token_hash = $')) {
      const row = state.tokens.get(values[0] as string);
      if (!row) return [];
      return [{
        id: row.id,
        user_id: row.user_id,
        user_role: row.user_role,
        org_id: row.org_id,
        expired: row.expired,
        revoked: row.revoked,
      }];
    }
    if (text.startsWith('UPDATE refresh_tokens') && text.includes('replaced_by')) {
      const rotatedId = values[1] as string;
      for (const row of state.tokens.values()) {
        if (row.id === rotatedId) row.revoked = true;
      }
      return [];
    }
    if (text.startsWith('UPDATE refresh_tokens') && text.includes('WHERE user_id = $')) {
      const userId = values[0] as string;
      for (const row of state.tokens.values()) {
        if (row.user_id === userId) row.revoked = true;
      }
      return [];
    }
    // audit_log inserts and anything else: recorded in calls, no rows.
    return [];
  }

  const sql = Object.assign(
    (strings: TemplateStringsArray, ...values: unknown[]): Promise<Record<string, unknown>[]> => {
      const text = strings.raw.join('$').replace(/\s+/g, ' ').trim();
      state.calls.push({ text, values });
      return Promise.resolve(dispatch(text, values));
    },
    { json: (v: unknown): unknown => v },
  );

  return { sql, state, reset, IDS };
});

vi.mock('@cope/db', () => ({ sql: db.sql }));
vi.mock('../services/messaging.js', () => ({
  sendWelcomeEmail: vi.fn(() => Promise.resolve()),
  sendCredentialsEmail: vi.fn(() => Promise.resolve()),
}));

import errorHandlerPlugin from '../plugins/error-handler.js';
import authPlugin, { type JwtPayload } from '../plugins/auth.js';
import authRoutes from './auth.js';
import { hashToken } from '../services/refresh-tokens.js';
import { sendCredentialsEmail } from '../services/messaging.js';

const { IDS } = db;

const CLINICIAN_EMAIL = 'cass.ward@example.org';
const MFA_EMAIL = 'mfa.doc@example.org';
const PATIENT_EMAIL = 'pat.doe@example.org';
const ADMIN_EMAIL = 'ada.admin@example.org';
const MFA_ADMIN_EMAIL = 'mfa.admin@example.org';
const CLINICIAN_PASSWORD = 'Sunlit-Harbor-42';
const PATIENT_PASSWORD = 'Quiet-Meadow-77';

// 4 rounds keeps fixtures fast; the login path COMPARES hashes (it does not
// enforce a cost factor on stored hashes), so any valid bcrypt hash works.
const CLINICIAN_HASH = bcrypt.hashSync(CLINICIAN_PASSWORD, 4);
const PATIENT_HASH = bcrypt.hashSync(PATIENT_PASSWORD, 4);
const MFA_SECRET = generateSecret();

function seed(): void {
  db.state.clinicians.set(CLINICIAN_EMAIL, {
    id: IDS.CLINICIAN,
    organisation_id: IDS.ORG,
    email: CLINICIAN_EMAIL,
    first_name: 'Cass',
    last_name: 'Ward',
    title: 'Dr',
    role: 'researcher',
    npi: null,
    mfa_enabled: false,
    mfa_secret: null,
    password_hash: CLINICIAN_HASH,
    must_change_password: true,
  });
  db.state.clinicians.set(MFA_EMAIL, {
    id: IDS.MFA_CLINICIAN,
    organisation_id: IDS.ORG,
    email: MFA_EMAIL,
    first_name: 'Milo',
    last_name: 'Franks',
    title: 'Dr',
    role: 'researcher',
    npi: null,
    mfa_enabled: true,
    mfa_secret: MFA_SECRET,
    password_hash: CLINICIAN_HASH,
    must_change_password: false,
  });
  db.state.clinicians.set(ADMIN_EMAIL, {
    id: IDS.ADMIN,
    organisation_id: IDS.ORG,
    email: ADMIN_EMAIL,
    first_name: 'Ada',
    last_name: 'Okafor',
    title: null,
    role: 'admin',
    npi: null,
    mfa_enabled: false,
    mfa_secret: null,
    password_hash: CLINICIAN_HASH,
    must_change_password: false,
  });
  db.state.clinicians.set(MFA_ADMIN_EMAIL, {
    id: IDS.MFA_ADMIN,
    organisation_id: IDS.ORG,
    email: MFA_ADMIN_EMAIL,
    first_name: 'Noor',
    last_name: 'Haddad',
    title: null,
    role: 'admin',
    npi: null,
    mfa_enabled: true,
    mfa_secret: MFA_SECRET,
    password_hash: CLINICIAN_HASH,
    must_change_password: false,
  });
  db.state.patients.set(PATIENT_EMAIL, {
    id: IDS.PATIENT,
    organisation_id: IDS.ORG,
    email: PATIENT_EMAIL,
    first_name: 'Pat',
    last_name: 'Doe',
    date_of_birth: '1990-01-01',
    status: 'active',
    preferred_name: null,
    password_hash: PATIENT_HASH,
  });
}

const callsMatching = (fragment: string): { text: string; values: unknown[] }[] =>
  db.state.calls.filter((c) => c.text.includes(fragment));

const wrongCodeFor = (valid: string): string => (valid === '000000' ? '111111' : '000000');

describe('auth routes', () => {
  let app: FastifyInstance;
  const routeConfigs = new Map<string, Record<string, unknown> | undefined>();

  beforeAll(async () => {
    app = Fastify({ logger: false });
    app.addHook('onRoute', (route) => {
      const methods = Array.isArray(route.method) ? route.method : [route.method];
      for (const m of methods) {
        routeConfigs.set(`${m} ${route.url}`, route.config as Record<string, unknown> | undefined);
      }
    });
    await app.register(errorHandlerPlugin);
    await app.register(authPlugin);
    await app.register(authRoutes, { prefix: '/api/v1/auth' });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    db.reset();
    seed();
    vi.mocked(sendCredentialsEmail).mockClear();
  });

  const login = (email: string, password: string) =>
    app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email, password } });

  const clinicianBearer = (): string =>
    `Bearer ${app.jwt.sign({
      sub: IDS.CLINICIAN, email: CLINICIAN_EMAIL, role: 'clinician', org_id: IDS.ORG,
    })}`;

  // ---------------------------------------------------------------------------
  // POST /login
  // ---------------------------------------------------------------------------
  describe('POST /login', () => {
    it('logs in a clinician via bcrypt and issues a token pair', async () => {
      const res = await login(CLINICIAN_EMAIL, CLINICIAN_PASSWORD);

      expect(res.statusCode).toBe(200);
      const { data } = res.json();
      expect(typeof data.access_token).toBe('string');
      expect(typeof data.refresh_token).toBe('string');
      expect(data.clinician_id).toBe(IDS.CLINICIAN);
      expect(data.org_id).toBe(IDS.ORG);
      expect(data.role).toBe('researcher');

      // A refresh token row was persisted (hashed).
      expect(db.state.tokens.has(hashToken(data.refresh_token))).toBe(true);

      // Successful login is audited.
      const audits = callsMatching('INSERT INTO audit_log');
      expect(audits.length).toBeGreaterThanOrEqual(1);
      expect(audits[0]!.values[2]).toBe(IDS.CLINICIAN); // actor_id
      expect(audits[0]!.values[11]).toBe(true); // success
    });

    it('reflects must_change_password=true in the login response (body + user object)', async () => {
      const res = await login(CLINICIAN_EMAIL, CLINICIAN_PASSWORD);
      const { data } = res.json();
      expect(data.must_change_password).toBe(true);
      expect(data.user.must_change_password).toBe(true);

      // NOTE: current behavior — the flag is carried in the response BODY, not
      // inside the signed JWT. JwtPayload declares an optional
      // must_change_password field but the login handler does not set it.
      const decoded = app.jwt.decode<JwtPayload>(data.access_token as string);
      expect(decoded).toMatchObject({
        sub: IDS.CLINICIAN, email: CLINICIAN_EMAIL, role: 'clinician', org_id: IDS.ORG,
      });
      expect(decoded?.must_change_password).toBeUndefined();
    });

    it('logs in a patient via bcrypt against patients.password_hash', async () => {
      const res = await login(PATIENT_EMAIL, PATIENT_PASSWORD);

      expect(res.statusCode).toBe(200);
      const { data } = res.json();
      expect(data.patient_id).toBe(IDS.PATIENT);
      expect(data.role).toBe('patient');
      expect(typeof data.refresh_token).toBe('string');

      const decoded = app.jwt.decode<JwtPayload>(data.access_token as string);
      expect(decoded).toMatchObject({ sub: IDS.PATIENT, role: 'patient', org_id: IDS.ORG });
    });

    it('rejects a wrong password with a generic 401', async () => {
      const res = await login(CLINICIAN_EMAIL, 'not-the-password');
      expect(res.statusCode).toBe(401);
      expect(res.json()).toEqual({
        success: false,
        error: { code: 'INVALID_CREDENTIALS', message: 'Invalid email or password' },
      });
    });

    it('returns byte-identical 401s for unknown email vs wrong password (no enumeration)', async () => {
      const wrongPassword = await login(CLINICIAN_EMAIL, 'not-the-password');
      const unknownEmail = await login('nobody@example.org', 'not-the-password');

      expect(unknownEmail.statusCode).toBe(401);
      expect(unknownEmail.statusCode).toBe(wrongPassword.statusCode);
      expect(unknownEmail.json()).toEqual(wrongPassword.json());
    });

    it('audits failed logins with success=false and a NULL actor id', async () => {
      await login(CLINICIAN_EMAIL, 'not-the-password');

      const audits = callsMatching('INSERT INTO audit_log');
      expect(audits).toHaveLength(1);
      expect(audits[0]!.values[2]).toBeNull(); // sentinel 'unknown' actor → NULL uuid
      expect(audits[0]!.values[11]).toBe(false); // success
      expect(audits[0]!.values[12]).toBe('invalid_credentials'); // failure_reason
    });

    it('rejects a malformed body (missing password) with 400', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { email: CLINICIAN_EMAIL },
      });
      expect(res.statusCode).toBe(400);
      expect(res.json().success).toBe(false);
    });

    // P0-W1-03: the token role must follow clinicians.role for admins, or every
    // requireRole(['admin']) route refuses the people the UI shows it to.
    it('signs an admin token for a clinician whose database role is admin', async () => {
      const res = await login(ADMIN_EMAIL, CLINICIAN_PASSWORD);
      expect(res.statusCode).toBe(200);
      const { data } = res.json();
      expect(data.role).toBe('admin');
      expect(app.jwt.decode<JwtPayload>(data.access_token as string)?.role).toBe('admin');
    });

    it('still signs a clinician token for every non-admin clinical role', async () => {
      const res = await login(CLINICIAN_EMAIL, CLINICIAN_PASSWORD);
      const { data } = res.json();
      expect(app.jwt.decode<JwtPayload>(data.access_token as string)?.role).toBe('clinician');
    });

    it('returns the MFA challenge { mfa_required, partial_token } for MFA-enabled clinicians', async () => {
      // authSessionResponse is shared by three response shapes; requiring the
      // full-session fields made this challenge 500 (pinned 2026-07-03).
      const res = await login(MFA_EMAIL, CLINICIAN_PASSWORD);
      expect(res.statusCode).toBe(200);
      const { data } = res.json();
      expect(data.mfa_required).toBe(true);
      expect(typeof data.partial_token).toBe('string');
      // No session credentials before the TOTP step.
      expect(data.access_token).toBeUndefined();
      expect(data.refresh_token).toBeUndefined();
    });
  });

  // ---------------------------------------------------------------------------
  // MFA — TOTP via otplib (real library; codes generated from the same secret)
  // ---------------------------------------------------------------------------
  describe('MFA', () => {
    const partialToken = (): string =>
      app.jwt.sign(
        {
          sub: IDS.MFA_CLINICIAN,
          email: MFA_EMAIL,
          role: 'clinician',
          org_id: IDS.ORG,
          mfa_pending: true,
          clinician_id: IDS.MFA_CLINICIAN,
        },
        { expiresIn: '5m' },
      );

    it('verify: accepts a valid TOTP code and issues the full token pair', async () => {
      const code = await generate({ secret: MFA_SECRET });
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/mfa/verify',
        headers: { authorization: `Bearer ${partialToken()}` },
        payload: { code },
      });

      expect(res.statusCode).toBe(200);
      const { data } = res.json();
      expect(typeof data.access_token).toBe('string');
      expect(typeof data.refresh_token).toBe('string');
      // Body role is the database role, as on the password path.
      expect(data.role).toBe('researcher');
      expect(data.user.role).toBe('researcher');
      expect(data.must_change_password).toBe(false);

      const decoded = app.jwt.decode<JwtPayload>(data.access_token as string);
      expect(decoded?.mfa_pending).toBeUndefined(); // full token, not another partial
      expect(decoded?.role).toBe('clinician');
    });

    it('verify: an admin with MFA gets an admin token and the admin role in the body', async () => {
      const challenge = await login(MFA_ADMIN_EMAIL, CLINICIAN_PASSWORD);
      const partial = challenge.json().data.partial_token as string;
      const code = await generate({ secret: MFA_SECRET });
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/mfa/verify',
        headers: { authorization: `Bearer ${partial}` },
        payload: { code },
      });

      expect(res.statusCode).toBe(200);
      const { data } = res.json();
      expect(data.role).toBe('admin');
      expect(data.user.role).toBe('admin');
      expect(app.jwt.decode<JwtPayload>(data.access_token as string)?.role).toBe('admin');
    });

    it('verify: the token role comes from the database, not from the partial token', async () => {
      // A partial token claiming admin for a non-admin must not mint an admin session.
      const forged = app.jwt.sign(
        {
          sub: IDS.MFA_CLINICIAN, email: MFA_EMAIL, role: 'admin', org_id: IDS.ORG,
          mfa_pending: true, clinician_id: IDS.MFA_CLINICIAN,
        },
        { expiresIn: '5m' },
      );
      const code = await generate({ secret: MFA_SECRET });
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/mfa/verify',
        headers: { authorization: `Bearer ${forged}` },
        payload: { code },
      });

      expect(res.statusCode).toBe(200);
      const decoded = app.jwt.decode<JwtPayload>(res.json().data.access_token as string);
      expect(decoded?.role).toBe('clinician');
    });

    it('verify: rejects a wrong TOTP code with 401 and audits the failure', async () => {
      const valid = await generate({ secret: MFA_SECRET });
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/mfa/verify',
        headers: { authorization: `Bearer ${partialToken()}` },
        payload: { code: wrongCodeFor(valid) },
      });

      expect(res.statusCode).toBe(401);
      expect(res.json().error.code).toBe('MFA_INVALID');

      const audits = callsMatching('INSERT INTO audit_log');
      expect(audits).toHaveLength(1);
      expect(audits[0]!.values[11]).toBe(false);
      expect(audits[0]!.values[12]).toBe('mfa_invalid');
    });

    it('verify: rejects a full (non-pending) token with 400', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/mfa/verify',
        headers: { authorization: clinicianBearer() },
        payload: { code: '123456' },
      });
      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe('BAD_REQUEST');
    });

    it('verify: rejects garbage bearer tokens with 401', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/mfa/verify',
        headers: { authorization: 'Bearer not-a-jwt' },
        payload: { code: '123456' },
      });
      expect(res.statusCode).toBe(401);
    });

    it('partial tokens never authorize normal authenticated endpoints', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/change-password',
        headers: { authorization: `Bearer ${partialToken()}` },
        payload: { currentPassword: CLINICIAN_PASSWORD, newPassword: 'brand-new-password' },
      });
      expect(res.statusCode).toBe(401);
      expect(res.json().error.code).toBe('UNAUTHORIZED');
    });

    it('enroll: returns a secret + otpauth URI and stores the secret with MFA still off', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/mfa/enroll',
        headers: { authorization: clinicianBearer() },
      });

      expect(res.statusCode).toBe(200);
      const { data } = res.json();
      expect(typeof data.secret).toBe('string');
      expect(data.otpauth_url).toMatch(/^otpauth:\/\/totp\/COPE/);

      const row = db.state.clinicians.get(CLINICIAN_EMAIL)!;
      expect(row.mfa_secret).toBe(data.secret);
      expect(row.mfa_enabled).toBe(false); // only /mfa/activate switches it on
    });

    it('enroll: is forbidden for patients', async () => {
      const patientToken = app.jwt.sign({
        sub: IDS.PATIENT, email: PATIENT_EMAIL, role: 'patient', org_id: IDS.ORG,
      });
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/mfa/enroll',
        headers: { authorization: `Bearer ${patientToken}` },
      });
      expect(res.statusCode).toBe(403);
    });

    it('activate: flips MFA on after the first valid code for the enrolled secret', async () => {
      const enroll = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/mfa/enroll',
        headers: { authorization: clinicianBearer() },
      });
      const secret = enroll.json().data.secret as string;
      const code = await generate({ secret });

      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/mfa/activate',
        headers: { authorization: clinicianBearer() },
        payload: { code },
      });

      expect(res.statusCode).toBe(200);
      expect(res.json().data).toEqual({ mfa_enabled: true });
      expect(db.state.clinicians.get(CLINICIAN_EMAIL)!.mfa_enabled).toBe(true);
      expect(callsMatching('UPDATE clinicians SET mfa_enabled = TRUE')).toHaveLength(1);
    });

    it('activate: rejects an invalid code and leaves MFA off', async () => {
      const enroll = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/mfa/enroll',
        headers: { authorization: clinicianBearer() },
      });
      const valid = await generate({ secret: enroll.json().data.secret as string });

      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/mfa/activate',
        headers: { authorization: clinicianBearer() },
        payload: { code: wrongCodeFor(valid) },
      });

      expect(res.statusCode).toBe(401);
      expect(res.json().error.code).toBe('MFA_INVALID');
      expect(db.state.clinicians.get(CLINICIAN_EMAIL)!.mfa_enabled).toBe(false);
    });
  });

  // ---------------------------------------------------------------------------
  // POST /refresh — rotation + RFC 6819 reuse detection at the HTTP level
  // (the happy-path rotation contract itself is covered in
  // services/refresh-tokens.test.ts)
  // ---------------------------------------------------------------------------
  describe('POST /refresh', () => {
    it('rotates and DELIVERS the new token pair on refresh', async () => {
      // Requiring full-session fields on this shared schema made the refresh
      // 500 after rotation had already committed — the replacement token was
      // minted but never delivered, killing the session line (pinned
      // 2026-07-03).
      const loginRes = await login(CLINICIAN_EMAIL, CLINICIAN_PASSWORD);
      const oldToken = loginRes.json().data.refresh_token as string;

      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/refresh',
        payload: { refresh_token: oldToken },
      });

      expect(res.statusCode).toBe(200);
      const { data } = res.json();
      expect(typeof data.access_token).toBe('string');
      expect(typeof data.refresh_token).toBe('string');
      expect(data.refresh_token).not.toBe(oldToken);

      // Old token revoked; the delivered replacement is the only live one.
      expect(db.state.tokens.get(hashToken(oldToken))!.revoked).toBe(true);
      const live = [...db.state.tokens.values()].filter(
        (t) => t.user_id === IDS.CLINICIAN && !t.revoked,
      );
      expect(live).toHaveLength(1);
      expect(hashToken(data.refresh_token)).toBe(
        [...db.state.tokens.entries()].find(([, t]) => !t.revoked && t.user_id === IDS.CLINICIAN)![0],
      );
    });

    it('keeps the admin role across a refresh', async () => {
      const loginRes = await login(ADMIN_EMAIL, CLINICIAN_PASSWORD);
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/refresh',
        payload: { refresh_token: loginRes.json().data.refresh_token as string },
      });
      expect(res.statusCode).toBe(200);
      const decoded = app.jwt.decode<JwtPayload>(res.json().data.access_token as string);
      expect(decoded?.role).toBe('admin');
    });

    it('re-reads the role on refresh, so a demoted admin loses the admin token', async () => {
      const loginRes = await login(ADMIN_EMAIL, CLINICIAN_PASSWORD);
      db.state.clinicians.get(ADMIN_EMAIL)!.role = 'psychiatrist';
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/refresh',
        payload: { refresh_token: loginRes.json().data.refresh_token as string },
      });
      const decoded = app.jwt.decode<JwtPayload>(res.json().data.access_token as string);
      expect(decoded?.role).toBe('clinician');
    });

    it('rejects replay of an already-rotated token and revokes the whole family', async () => {
      const loginRes = await login(CLINICIAN_EMAIL, CLINICIAN_PASSWORD);
      const oldToken = loginRes.json().data.refresh_token as string;

      // First use rotates it (response 500s per the FIXME above, but the
      // rotation is committed server-side).
      await app.inject({
        method: 'POST', url: '/api/v1/auth/refresh', payload: { refresh_token: oldToken },
      });

      // Replaying the rotated token must be treated as theft.
      const replay = await app.inject({
        method: 'POST', url: '/api/v1/auth/refresh', payload: { refresh_token: oldToken },
      });
      expect(replay.statusCode).toBe(401);
      expect(replay.json().error.code).toBe('INVALID_REFRESH_TOKEN');

      // The revoke-all UPDATE fired for this user…
      const revokeAll = db.state.calls.filter(
        (c) => c.text.startsWith('UPDATE refresh_tokens') && c.text.includes('WHERE user_id = $'),
      );
      expect(revokeAll.length).toBeGreaterThanOrEqual(1);
      expect(revokeAll.at(-1)!.values[0]).toBe(IDS.CLINICIAN);

      // …and no live token remains anywhere in the chain.
      const live = [...db.state.tokens.values()].filter(
        (t) => t.user_id === IDS.CLINICIAN && !t.revoked,
      );
      expect(live).toHaveLength(0);
    });

    it('rejects an unknown refresh token with 401', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/refresh',
        payload: { refresh_token: 'unknown-token' },
      });
      expect(res.statusCode).toBe(401);
      expect(res.json().error.code).toBe('INVALID_REFRESH_TOKEN');
    });
  });

  // ---------------------------------------------------------------------------
  // POST /change-password — forced password change flow
  // ---------------------------------------------------------------------------
  describe('POST /change-password', () => {
    const change = (payload: Record<string, unknown>, auth: string | null = clinicianBearer()) =>
      app.inject({
        method: 'POST',
        url: '/api/v1/auth/change-password',
        ...(auth ? { headers: { authorization: auth } } : {}),
        payload,
      });

    it('changes the password and clears must_change_password', async () => {
      const res = await change({
        currentPassword: CLINICIAN_PASSWORD,
        newPassword: 'Completely-New-99',
      });

      expect(res.statusCode).toBe(200);
      expect(res.json().data.must_change_password).toBe(false);

      const updates = callsMatching('UPDATE clinicians SET password_hash');
      expect(updates).toHaveLength(1);
      // The stored hash is a real bcrypt hash of the NEW password.
      expect(bcrypt.compareSync('Completely-New-99', updates[0]!.values[0] as string)).toBe(true);
      expect(db.state.clinicians.get(CLINICIAN_EMAIL)!.must_change_password).toBe(false);
    });

    it('rejects passwords under 8 characters without touching the database', async () => {
      const res = await change({ currentPassword: CLINICIAN_PASSWORD, newPassword: 'short7!' });

      expect(res.statusCode).toBe(422);
      expect(res.json().error.code).toBe('VALIDATION_ERROR');
      expect(callsMatching('UPDATE clinicians SET password_hash')).toHaveLength(0);
    });

    it('rejects reusing the current password', async () => {
      const res = await change({
        currentPassword: CLINICIAN_PASSWORD,
        newPassword: CLINICIAN_PASSWORD,
      });
      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe('SAME_PASSWORD');
    });

    it('rejects a wrong current password with 401', async () => {
      const res = await change({
        currentPassword: 'not-my-password',
        newPassword: 'Completely-New-99',
      });
      expect(res.statusCode).toBe(401);
      expect(res.json().error.code).toBe('INVALID_PASSWORD');
      expect(callsMatching('UPDATE clinicians SET password_hash')).toHaveLength(0);
    });

    it('requires authentication', async () => {
      const res = await change(
        { currentPassword: CLINICIAN_PASSWORD, newPassword: 'Completely-New-99' },
        null,
      );
      expect(res.statusCode).toBe(401);
    });
  });

  // ---------------------------------------------------------------------------
  // POST /register-demo — email enumeration prevention
  // ---------------------------------------------------------------------------
  describe('POST /register-demo', () => {
    const registerDemo = (email: string) =>
      app.inject({
        method: 'POST',
        url: '/api/v1/auth/register-demo',
        payload: { email, firstName: 'Demo', lastName: 'User' },
      });

    it('creates a demo clinician with an emailed 12-char temp password', async () => {
      const res = await registerDemo('new.demo@example.org');
      expect(res.statusCode).toBe(200);

      const inserts = callsMatching('INSERT INTO clinicians');
      expect(inserts).toHaveLength(1);

      expect(sendCredentialsEmail).toHaveBeenCalledTimes(1);
      const emailArgs = vi.mocked(sendCredentialsEmail).mock.calls[0]![0];
      expect(emailArgs.to).toBe('new.demo@example.org');
      expect(emailArgs.tempPassword).toHaveLength(12);
      expect(emailArgs.tempPassword).not.toMatch(/[IlO0]/); // ambiguous chars excluded

      // Stored hash is bcrypt of the emailed temp password.
      expect(bcrypt.compareSync(emailArgs.tempPassword, inserts[0]!.values[4] as string)).toBe(true);
      // New accounts always start in the forced-password-change state.
      expect(db.state.clinicians.get('new.demo@example.org')!.must_change_password).toBe(true);
    });

    it('returns an identical success body for existing emails (no enumeration)', async () => {
      const fresh = await registerDemo('new.demo@example.org');
      vi.mocked(sendCredentialsEmail).mockClear();
      const insertsBefore = callsMatching('INSERT INTO clinicians').length;

      const existing = await registerDemo(CLINICIAN_EMAIL);

      expect(existing.statusCode).toBe(200);
      expect(existing.json()).toEqual(fresh.json());
      expect(callsMatching('INSERT INTO clinicians')).toHaveLength(insertsBefore);
      expect(sendCredentialsEmail).not.toHaveBeenCalled();
    });
  });

  // ---------------------------------------------------------------------------
  // POST /logout
  // ---------------------------------------------------------------------------
  describe('POST /logout', () => {
    it('revokes every live session for the user', async () => {
      const loginRes = await login(CLINICIAN_EMAIL, CLINICIAN_PASSWORD);
      const token = loginRes.json().data.access_token as string;

      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/logout',
        headers: { authorization: `Bearer ${token}` },
      });

      expect(res.statusCode).toBe(200);
      const live = [...db.state.tokens.values()].filter(
        (t) => t.user_id === IDS.CLINICIAN && !t.revoked,
      );
      expect(live).toHaveLength(0);
    });
  });

  // ---------------------------------------------------------------------------
  // Per-route rate-limit configuration (enforced by @fastify/rate-limit,
  // registered globally in app.ts; asserting the declared configs here avoids
  // spinning real timers)
  // ---------------------------------------------------------------------------
  describe('rate limiting', () => {
    it.each([
      ['POST /api/v1/auth/login', { max: 10, timeWindow: '1 minute' }],
      ['POST /api/v1/auth/mfa/verify', { max: 10, timeWindow: '1 minute' }],
      ['POST /api/v1/auth/refresh', { max: 60, timeWindow: '1 minute' }],
      ['POST /api/v1/auth/register', { max: 5, timeWindow: '1 minute' }],
      ['POST /api/v1/auth/register-demo', { max: 20, timeWindow: '15 minutes' }],
    ])('%s declares rateLimit %o', (route, expected) => {
      const config = routeConfigs.get(route);
      expect(config, `route ${route} should be registered`).toBeDefined();
      expect(config?.['rateLimit']).toEqual(expected);
    });
  });
});
