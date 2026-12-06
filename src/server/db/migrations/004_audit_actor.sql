-- Who did it: the signed-in user (auth enabled), `local` (no-login mode),
-- `mcp` or `system`. NULL for events written before schema 4.
ALTER TABLE audit_events ADD COLUMN actor TEXT;
