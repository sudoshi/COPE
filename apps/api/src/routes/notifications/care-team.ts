import { sql } from '@cope/db';
import type { JwtPayload } from '../../plugins/auth.js';
import { dispatchPushToPatient } from '../../services/push-delivery.js';
import {
  buildAssessmentRequestPushPayload,
  buildSecureMessagePushPayload,
} from '../../services/pushPayloadPolicy.js';

/** Check before loading a field key. The write itself also checks membership. */
export async function canContactPatient(user: JwtPayload, patientId: string): Promise<boolean> {
  if (user.role !== 'clinician' && user.role !== 'admin') return false;
  const [row] = await sql`
    SELECT 1 WHERE witness_care_team_member(${patientId}, ${user.org_id}, ${user.sub})
  `;
  return Boolean(row);
}

// Called only after a new publication commits. No free text, scale, actor or
// resource IDs can be passed into either lock-screen payload.
export async function notifyPatient(patientId: string, kind: 'request' | 'takeaway') {
  const payload =
    kind === 'request' ? buildAssessmentRequestPushPayload() : buildSecureMessagePushPayload();
  try {
    const result = await dispatchPushToPatient(patientId, payload);
    return {
      sent: result.delivered,
      suppressed_reason: result.delivered
        ? null
        : (result.suppressedReason ?? (result.hadTokens ? 'delivery_failed' : 'no_push_token')),
    };
  } catch {
    // Provider errors can include tokens. A failed optional push never turns
    // an already-saved request or focus into an apparent publishing failure.
    return { sent: false, suppressed_reason: 'delivery_failed' };
  }
}
