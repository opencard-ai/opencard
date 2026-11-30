-- Support the UTC-day registration count while the open-signup cap lock is held.
-- Do not merge until KC approves via the OpenCard lead; do not apply to production in this PR.
-- Forward-only migration convention; separately approved rollback:
-- DROP INDEX IF EXISTS agents_created_at_idx;
CREATE INDEX IF NOT EXISTS agents_created_at_idx ON agents (created_at);
