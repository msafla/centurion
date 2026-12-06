-- Every business operation is reachable through MCP (Code Mode). Writes stay
-- proposals approved by a human; a proposal now records the exact route it
-- will call, and may not belong to a plan (creating a plan or a clause).

CREATE TABLE mcp_proposals_new (
  id                       TEXT PRIMARY KEY,
  plan_id                  TEXT REFERENCES plans(id) ON DELETE RESTRICT,
  tool                     TEXT NOT NULL,
  normalized_arguments_json TEXT NOT NULL,
  diff_json                TEXT NOT NULL,
  route_json               TEXT,
  base_plan_revision       INTEGER NOT NULL,
  arguments_hash           TEXT NOT NULL,
  engine_epoch             TEXT NOT NULL,
  state                    TEXT NOT NULL CHECK (state IN ('pending','applied','rejected','expired')),
  expires_at               TEXT NOT NULL,
  result_json              TEXT,
  created_at               TEXT NOT NULL,
  updated_at               TEXT NOT NULL
) STRICT;

INSERT INTO mcp_proposals_new
  (id, plan_id, tool, normalized_arguments_json, diff_json, route_json, base_plan_revision,
   arguments_hash, engine_epoch, state, expires_at, result_json, created_at, updated_at)
SELECT id, plan_id, tool, normalized_arguments_json, diff_json, NULL, base_plan_revision,
       arguments_hash, engine_epoch, state, expires_at, result_json, created_at, updated_at
FROM mcp_proposals;

DROP TABLE mcp_proposals;
ALTER TABLE mcp_proposals_new RENAME TO mcp_proposals;
CREATE INDEX mcp_proposals_expires ON mcp_proposals(expires_at);

-- Two new permission groups, off by default like every write.
ALTER TABLE mcp_policy ADD COLUMN write_plans_enabled INTEGER NOT NULL DEFAULT 0 CHECK (write_plans_enabled IN (0,1));
ALTER TABLE mcp_policy ADD COLUMN write_clauses_enabled INTEGER NOT NULL DEFAULT 0 CHECK (write_clauses_enabled IN (0,1));
