// =============================================================================
// COPE API — POST /admin/users (audit B-02)
// Adding a staff member must produce an account that person can sign in to.
// =============================================================================

import { describe, it, expect, vi, beforeEach } from 'vitest';
import Fastify from 'fastify';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import bcrypt from 'bcryptjs';
import type { JwtPayload } from '../../plugins/auth.js';
import errorHandlerPlugin from '../../plugins/error-handler.js';

const db = vi.hoisted(() => {
  const calls: { text: string; values: unknown[] }[] = [];
  const state = { emailTaken: false, committed: false, rolledBack: false };
  const sqlFake = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = strings.join('$?').replace(/\s+/g, ' ').trim();
    return {
      then: (resolve: (rows: unknown[]) => unknown, reject: (err: unknown) => unknown) => {
        calls.push({ text, values });
        let rows: unknown[] = [];
        if (text.startsWith('SELECT id FROM clinicians WHERE lower(email)')) rows = state.emailTaken ? [{ id: 'x' }] : [];
        else if (text.startsWith('INSERT INTO clinicians')) {
          rows = [{ id: 'new-id', email: values[1], role: values[5], created_at: '2026-12-28T00:00:00Z' }];
        }
        return Promise.resolve(rows).then(resolve, reject);
      },
    };
  };
  const sql = Object.assign(sqlFake, {
    begin: async (fn: (tx: typeof sqlFake) => Promise<unknown>) => {
      try {
        const out = await fn(sqlFake);
        state.committed = true;
        return out;
      } catch (err) {
        state.rolledBack = true;
        throw err;
      }
    },
  });
  return { calls, state, sql };
});
const mail = vi.hoisted(() => ({ sendCredentialsEmail: vi.fn(async (_: { to: string; firstName: string; tempPassword: string }) => {}) }));
const audit = vi.hoisted(() => ({ auditLog: vi.fn(async () => {}) }));
const cfg = vi.hoisted(() => ({ config: { resendApiKey: 'test-key' } }));

vi.mock('@cope/db', () => ({ sql: db.sql }));
vi.mock('../../middleware/audit.js', () => audit);
vi.mock('../../services/messaging.js', () => mail);
vi.mock('../../config.js', () => cfg);

import adminRoutes, { generateTempPassword, STAFF_ROLES } from './index.js';

const ORG_ID = 'f46cc7e7-163a-4291-acc3-148044a5b232';
const user: JwtPayload = {
  sub: '22222222-2222-4222-8222-222222222222', role: 'admin', org_id: ORG_ID, email: 'admin@example.com',
};

async function buildApp(): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  await app.register(errorHandlerPlugin);
  const attach = async (req: FastifyRequest) => { req.user = user; };
  app.decorate('authenticate', attach);
  app.decorate('requireRole', () => attach);
  await app.register(adminRoutes, { prefix: '/admin' });
  await app.ready();
  return app;
}

const valid = { email: 'New.Nurse@Example.com', first_name: 'Nia', last_name: 'Okafor', role: 'nurse' };
const create = (app: FastifyInstance, payload: Record<string, unknown>) =>
  app.inject({ method: 'POST', url: '/admin/users', payload });
const insert = () => db.calls.find((c) => c.text.startsWith('INSERT INTO clinicians'));

describe('POST /admin/users', () => {
  beforeEach(() => {
    db.calls.length = 0;
    Object.assign(db.state, { emailTaken: false, committed: false, rolledBack: false });
    mail.sendCredentialsEmail.mockReset();
    mail.sendCredentialsEmail.mockResolvedValue(undefined);
    audit.auditLog.mockClear();
    cfg.config.resendApiKey = 'test-key';
  });

  it('creates an account that can sign in, in the admin\'s organisation', async () => {
    const res = await create(await buildApp(), valid);
    expect(res.statusCode).toBe(201);
    expect(res.json().data).toMatchObject({ id: 'new-id', role: 'nurse', credentials_emailed: true });

    const row = insert();
    expect(row?.text).toContain('password_hash, must_change_password');
    expect(row?.text).toMatch(/\$\?, TRUE, TRUE, FALSE \)/); // must change password, active, no MFA yet
    expect(row?.values[0]).toBe(ORG_ID);
    expect(row?.values[1]).toBe('new.nurse@example.com');

    const sent = mail.sendCredentialsEmail.mock.calls[0]?.[0];
    expect(sent?.to).toBe('new.nurse@example.com');
    const hash = row?.values.find((v) => typeof v === 'string' && v.startsWith('$2')) as string;
    expect(bcrypt.getRounds(hash)).toBe(12);
    expect(await bcrypt.compare(sent?.tempPassword ?? '', hash)).toBe(true);
    expect(db.state.committed).toBe(true);
    expect(audit.auditLog).toHaveBeenCalledTimes(1);
  });

  it('never returns the temporary password', async () => {
    const res = await create(await buildApp(), valid);
    const sent = mail.sendCredentialsEmail.mock.calls[0]?.[0];
    expect(res.body).not.toContain(sent?.tempPassword ?? 'missing');
    expect(res.body).not.toContain('password');
  });

  it('accepts every role the table accepts', async () => {
    const app = await buildApp();
    for (const role of STAFF_ROLES) {
      expect((await create(app, { ...valid, role })).statusCode).toBe(201);
    }
  });

  // The old schema offered 'clinician', which the table rejects with a 500.
  it('rejects roles the table does not accept, and a missing role', async () => {
    const app = await buildApp();
    expect((await create(app, { ...valid, role: 'clinician' })).statusCode).toBeGreaterThanOrEqual(400);
    const { role: _role, ...noRole } = valid;
    expect((await create(app, noRole)).statusCode).toBeGreaterThanOrEqual(400);
    expect(insert()).toBeUndefined();
  });

  it('refuses a duplicate email, whatever its letter case', async () => {
    db.state.emailTaken = true;
    const res = await create(await buildApp(), valid);
    expect(res.statusCode).toBe(409);
    expect(insert()).toBeUndefined();
    expect(mail.sendCredentialsEmail).not.toHaveBeenCalled();
  });

  it('keeps no account when the sign-in email cannot be sent', async () => {
    mail.sendCredentialsEmail.mockRejectedValueOnce(new Error('resend down'));
    const res = await create(await buildApp(), valid);
    expect(res.statusCode).toBe(502);
    expect(res.json().error.code).toBe('EMAIL_FAILED');
    expect(db.state.rolledBack).toBe(true);
    expect(db.state.committed).toBe(false);
    expect(audit.auditLog).not.toHaveBeenCalled();
  });

  it('creates nothing when email is not configured', async () => {
    cfg.config.resendApiKey = '';
    const res = await create(await buildApp(), valid);
    expect(res.statusCode).toBe(503);
    expect(insert()).toBeUndefined();
    expect(mail.sendCredentialsEmail).not.toHaveBeenCalled();
  });
});

describe('generateTempPassword', () => {
  it('is 12 characters with no look-alikes or punctuation', () => {
    for (let i = 0; i < 200; i += 1) {
      expect(generateTempPassword()).toMatch(/^[A-HJ-NP-Za-hjkmnp-z2-9]{12}$/);
    }
  });
});
