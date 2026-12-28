// =============================================================================
// COPE API — Clinician access check for a single patient record
// =============================================================================

import { sql } from '@cope/db';
import type { JwtPayload } from '../plugins/auth.js';

/**
 * True when the caller may act on this patient's record: an active clinician in
 * the patient's organisation who is on the active care team, or an admin there.
 *
 * Admin status is read from the clinicians row, not the token: password and MFA
 * logins sign every clinician JWT as role 'clinician', so the token alone cannot
 * identify an admin.
 */
export async function canAccessPatient(
  user: Pick<JwtPayload, 'sub' | 'org_id' | 'role'>,
  patientId: string,
): Promise<boolean> {
  if (user.role === 'patient') return false;

  const [row] = await sql<{ id: string }[]>`
    SELECT p.id FROM patients p
    JOIN clinicians viewer ON viewer.id = ${user.sub}
      AND viewer.organisation_id = p.organisation_id AND viewer.is_active
    WHERE p.id = ${patientId} AND p.organisation_id = ${user.org_id} AND p.is_active
      AND (viewer.role = 'admin' OR witness_care_team_member(p.id, p.organisation_id, viewer.id))
  `;
  return Boolean(row);
}
