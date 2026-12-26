-- =============================================================================
-- COPE — Migration 027: Canonical Clinician Message Acknowledgements & Create Replay
-- Supports ACUM-COPE-DEV-002 (Wave 2):
--   1. Explicit acknowledged_at / acknowledged_by on messages so mobile clients
--      NEVER infer acknowledgement from read receipts
--   2. Sender-scoped client_message_id lookup index supporting idempotent replay
--      on POST /api/v1/messages thread creation after lost ACK
-- =============================================================================

ALTER TABLE messages
    ADD COLUMN IF NOT EXISTS acknowledged_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS acknowledged_by UUID REFERENCES clinicians(id) ON DELETE SET NULL;

COMMENT ON COLUMN messages.acknowledged_at IS 'Explicit clinician acknowledgement timestamp (distinct from read receipts).';
COMMENT ON COLUMN messages.acknowledged_by IS 'Clinician who explicitly acknowledged this message.';

CREATE UNIQUE INDEX IF NOT EXISTS idx_messages_sender_client_msg_id
    ON messages(sender_id, client_message_id)
    WHERE client_message_id IS NOT NULL;
