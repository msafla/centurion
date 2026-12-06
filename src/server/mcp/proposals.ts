import { createHash, randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { MAX_PENDING_PROPOSALS, PREVIEW_TTL_MS } from '../../shared/limits';
import { ControlMetadataSchema } from '../../shared/schemas';
import { runWithPrivateContext } from '../context';
import { controlInPlan, occurrenceInPlan, planInScope } from '../db/scoping';
import { clausesForControl } from '../domain/clauses';
import { metadataOf, rowToSchedule } from '../domain/controls';
import { toPlanDto } from '../domain/plans';
import { toRealizationDto } from '../domain/realizations';
import { generateDates } from '../domain/schedule';
import { createSchedulePreview } from '../domain/schedule-preview';
import { AppError, parseInput } from '../http/errors';
import type { Runtime } from '../runtime';
import type { WriteTool } from './policy';
import { WRITE_ARGUMENTS } from './write-arguments';

export type { WriteTool } from './policy';

type Route = { method: 'POST' | 'PATCH' | 'PUT'; url: string };

export type ProposalRow = {
  id: string;
  plan_id: string | null;
  tool: WriteTool;
  normalized_arguments_json: string;
  diff_json: string;
  route_json: string | null;
  base_plan_revision: number;
  arguments_hash: string;
  engine_epoch: string;
  state: 'pending' | 'applied' | 'rejected' | 'expired';
  expires_at: string;
  result_json: string | null;
  created_at: string;
  updated_at: string;
};

export type ProposalDto = {
  id: string;
  tool: WriteTool;
  plan_id: string | null;
  target_id: string | null;
  state: ProposalRow['state'];
  expires_at: string;
  diff: { before: unknown; after: unknown };
  result: unknown | null;
};

const Args = WRITE_ARGUMENTS;

function hash(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function toDto(row: ProposalRow): ProposalDto {
  const diff = JSON.parse(row.diff_json) as {
    before: unknown;
    after: unknown;
    target_id?: string | null;
  };
  return {
    id: row.id,
    tool: row.tool,
    plan_id: row.plan_id,
    target_id: diff.target_id ?? null,
    state: row.state,
    expires_at: row.expires_at,
    diff: { before: diff.before, after: diff.after },
    result: row.result_json ? (JSON.parse(row.result_json) as unknown) : null,
  };
}

type Prepared = {
  planId: string | null;
  payload: unknown;
  targetId: string | null;
  diff: { before: unknown; after: unknown };
  route: Route;
};

const controlUrl = (planId: string, controlId: string) =>
  `/api/plans/${planId}/controls/${controlId}`;

/** Validates the arguments, computes the before/after diff and the exact route to apply. */
function prepare(runtime: Runtime, tool: WriteTool, args: unknown): Prepared {
  const db = runtime.db.db;
  switch (tool) {
    case 'create_plan': {
      const input = parseInput(Args.create_plan, args);
      if (db.prepare('SELECT 1 FROM plans WHERE year = ?').get(input.year)) {
        throw new AppError(409, 'year_exists', 'A plan already exists for this year');
      }
      return {
        planId: null,
        payload: input,
        targetId: null,
        diff: { before: null, after: input },
        route: { method: 'POST', url: '/api/plans' },
      };
    }
    case 'update_plan': {
      const parsed = parseInput(Args.update_plan, args);
      const before = toPlanDto(planInScope(db, parsed.plan_id));
      return {
        planId: parsed.plan_id,
        payload: parsed.input,
        targetId: parsed.plan_id,
        diff: {
          before: { name: before.name, perimeter: before.perimeter },
          after: { name: before.name, perimeter: before.perimeter, ...parsed.input },
        },
        route: { method: 'PATCH', url: `/api/plans/${parsed.plan_id}` },
      };
    }
    case 'clone_plan': {
      const parsed = parseInput(Args.clone_plan, args);
      const plan = planInScope(db, parsed.plan_id);
      if (db.prepare('SELECT 1 FROM plans WHERE year = ?').get(plan.year + 1)) {
        throw new AppError(409, 'year_exists', 'A plan already exists for the next year');
      }
      const controls = (
        db
          .prepare("SELECT COUNT(*) AS n FROM controls WHERE plan_id = ? AND status = 'active'")
          .get(parsed.plan_id) as { n: number }
      ).n;
      return {
        planId: parsed.plan_id,
        payload: {},
        targetId: parsed.plan_id,
        diff: {
          before: { year: plan.year, name: plan.name },
          after: { year: plan.year + 1, active_controls_copied: controls },
        },
        route: { method: 'POST', url: `/api/plans/${parsed.plan_id}/clone` },
      };
    }
    case 'create_control': {
      const parsed = parseInput(Args.create_control, args);
      const plan = planInScope(db, parsed.plan_id);
      const dates = generateDates(plan.year, parsed.input.schedule, {
        active_from: parsed.input.active_from,
        active_to: parsed.input.active_to,
      });
      return {
        planId: parsed.plan_id,
        payload: parsed.input,
        targetId: null,
        diff: {
          before: null,
          after: {
            definition: parsed.input,
            calendar: {
              count: dates.length,
              sample: dates.slice(0, 100),
              truncated: dates.length > 100,
            },
          },
        },
        route: { method: 'POST', url: `/api/plans/${parsed.plan_id}/controls` },
      };
    }
    case 'duplicate_control': {
      const parsed = parseInput(Args.duplicate_control, args);
      const control = controlInPlan(db, parsed.plan_id, parsed.control_id);
      return {
        planId: parsed.plan_id,
        payload: { new_code: parsed.new_code },
        targetId: parsed.control_id,
        diff: {
          before: { code: control.code, title: control.title },
          after: { code: parsed.new_code, title: control.title },
        },
        route: {
          method: 'POST',
          url: `${controlUrl(parsed.plan_id, parsed.control_id)}/duplicate`,
        },
      };
    }
    case 'update_control_metadata': {
      const parsed = parseInput(Args.update_control_metadata, args);
      const control = controlInPlan(db, parsed.plan_id, parsed.control_id);
      if (control.status === 'archived') {
        throw new AppError(409, 'control_archived', 'Archived control cannot be edited');
      }
      const before = metadataOf(db, control);
      const merged = parseInput(ControlMetadataSchema, { ...before, ...parsed.input });
      return {
        planId: parsed.plan_id,
        payload: merged,
        targetId: parsed.control_id,
        diff: { before, after: merged },
        route: { method: 'PATCH', url: controlUrl(parsed.plan_id, parsed.control_id) },
      };
    }
    case 'change_schedule': {
      const parsed = parseInput(Args.change_schedule, args);
      const control = controlInPlan(db, parsed.plan_id, parsed.control_id);
      // The same preview a person gets in the UI; the proposal applies it.
      const preview = createSchedulePreview(
        runtime,
        parsed.plan_id,
        parsed.control_id,
        parsed.input,
        'mcp',
      );
      return {
        planId: parsed.plan_id,
        payload: { preview_id: preview.preview_id },
        targetId: parsed.control_id,
        diff: {
          before: {
            schedule: rowToSchedule(control),
            active_from: control.active_from,
            active_to: control.active_to,
          },
          after: { ...parsed.input, counts: preview.counts, sample: preview.sample },
        },
        route: {
          method: 'POST',
          url: `${controlUrl(parsed.plan_id, parsed.control_id)}/schedule-apply`,
        },
      };
    }
    case 'archive_control': {
      const parsed = parseInput(Args.archive_control, args);
      const control = controlInPlan(db, parsed.plan_id, parsed.control_id);
      if (control.status === 'archived') {
        throw new AppError(409, 'control_archived', 'Control already archived');
      }
      const superseded = (
        db
          .prepare(
            `SELECT COUNT(*) AS n FROM occurrences
              WHERE control_id = ? AND state = 'open' AND occurrence_date >= ?`,
          )
          .get(parsed.control_id, parsed.effective_date) as { n: number }
      ).n;
      return {
        planId: parsed.plan_id,
        payload: { effective_date: parsed.effective_date },
        targetId: parsed.control_id,
        diff: {
          before: { code: control.code, status: control.status },
          after: {
            code: control.code,
            status: 'archived',
            effective_date: parsed.effective_date,
            open_occurrences_superseded: superseded,
          },
        },
        route: {
          method: 'POST',
          url: `${controlUrl(parsed.plan_id, parsed.control_id)}/archive`,
        },
      };
    }
    case 'set_control_clauses': {
      const parsed = parseInput(Args.set_control_clauses, args);
      controlInPlan(db, parsed.plan_id, parsed.control_id);
      return {
        planId: parsed.plan_id,
        payload: { clause_ids: parsed.clause_ids },
        targetId: parsed.control_id,
        diff: {
          before: { clause_ids: clausesForControl(db, parsed.control_id) },
          after: { clause_ids: parsed.clause_ids },
        },
        route: {
          method: 'PUT',
          url: `${controlUrl(parsed.plan_id, parsed.control_id)}/clauses`,
        },
      };
    }
    case 'create_clause': {
      const input = parseInput(Args.create_clause, args);
      return {
        planId: null,
        payload: input,
        targetId: null,
        diff: { before: null, after: input },
        route: { method: 'POST', url: '/api/clauses' },
      };
    }
    case 'set_occurrence': {
      const parsed = parseInput(Args.set_occurrence, args);
      const occurrence = occurrenceInPlan(db, parsed.plan_id, parsed.occurrence_id);
      if (occurrence.state === 'superseded') {
        throw new AppError(409, 'occurrence_superseded', 'Superseded occurrence cannot be filled');
      }
      if (parsed.input.completed_date > runtime.clock.todayParis()) {
        throw new AppError(422, 'completed_date_in_future', 'Completed date is in the future');
      }
      const existing = db
        .prepare('SELECT * FROM realizations WHERE occurrence_id = ?')
        .get(parsed.occurrence_id) as Parameters<typeof toRealizationDto>[0] | undefined;
      return {
        planId: parsed.plan_id,
        payload: parsed.input,
        targetId: parsed.occurrence_id,
        diff: {
          before: existing ? toRealizationDto(existing) : null,
          after: parsed.input,
        },
        route: {
          method: 'PUT',
          url: `/api/plans/${parsed.plan_id}/occurrences/${parsed.occurrence_id}/status`,
        },
      };
    }
  }
}

export function createProposal(runtime: Runtime, tool: WriteTool, args: unknown): ProposalDto {
  const prepared = prepare(runtime, tool, args);
  const revision = prepared.planId ? planInScope(runtime.db.db, prepared.planId).data_revision : 0;
  const argumentsHash = hash(prepared.payload);
  const route = JSON.stringify(prepared.route);

  const duplicate = runtime.db.db
    .prepare(
      `SELECT * FROM mcp_proposals
        WHERE tool = ? AND plan_id IS ? AND arguments_hash = ? AND route_json = ?
          AND base_plan_revision = ? AND engine_epoch = ? AND state = 'pending'`,
    )
    .get(tool, prepared.planId, argumentsHash, route, revision, runtime.engineEpoch) as
    | ProposalRow
    | undefined;
  if (duplicate) return toDto(duplicate);

  const pending = (
    runtime.db.db
      .prepare("SELECT COUNT(*) AS n FROM mcp_proposals WHERE state = 'pending'")
      .get() as { n: number }
  ).n;
  if (pending >= MAX_PENDING_PROPOSALS) {
    throw new AppError(429, 'proposal_quota_exceeded', 'Too many pending proposals');
  }

  const id = randomUUID();
  const now = runtime.clock.nowUtc();
  const expiresAt = new Date(Date.parse(now) + PREVIEW_TTL_MS).toISOString();
  runtime.db.db
    .prepare(
      `INSERT INTO mcp_proposals
         (id, plan_id, tool, normalized_arguments_json, diff_json, route_json, base_plan_revision,
          arguments_hash, engine_epoch, state, expires_at, result_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, NULL, ?, ?)`,
    )
    .run(
      id,
      prepared.planId,
      tool,
      JSON.stringify(prepared.payload),
      JSON.stringify({ ...prepared.diff, target_id: prepared.targetId }),
      route,
      revision,
      argumentsHash,
      runtime.engineEpoch,
      expiresAt,
      now,
      now,
    );
  return toDto(getProposalRow(runtime, id));
}

function getProposalRow(runtime: Runtime, id: string): ProposalRow {
  const row = runtime.db.db.prepare('SELECT * FROM mcp_proposals WHERE id = ?').get(id) as
    | ProposalRow
    | undefined;
  if (!row) throw new AppError(404, 'not_found', 'Proposal not found');
  return row;
}

export function getProposal(runtime: Runtime, id: string): ProposalDto {
  return toDto(getProposalRow(runtime, id));
}

export function listProposals(
  runtime: Runtime,
  page: number,
  pageSize: number,
): { items: ProposalDto[]; page: number; page_size: number; total: number } {
  const total = (
    runtime.db.db.prepare('SELECT COUNT(*) AS n FROM mcp_proposals').get() as { n: number }
  ).n;
  const rows = runtime.db.db
    .prepare('SELECT * FROM mcp_proposals ORDER BY created_at DESC, id LIMIT ? OFFSET ?')
    .all(pageSize, (page - 1) * pageSize) as ProposalRow[];
  return { items: rows.map(toDto), page, page_size: pageSize, total };
}

export function rejectProposal(runtime: Runtime, id: string): ProposalDto {
  const row = getProposalRow(runtime, id);
  if (row.state === 'pending') {
    runtime.db.db
      .prepare("UPDATE mcp_proposals SET state = 'rejected', updated_at = ? WHERE id = ?")
      .run(runtime.clock.nowUtc(), id);
  }
  return toDto(getProposalRow(runtime, id));
}

/** Route of a proposal; rows written before schema 5 carry no route_json. */
function targetRoute(row: ProposalRow): Route {
  if (row.route_json) return JSON.parse(row.route_json) as Route;
  const diff = JSON.parse(row.diff_json) as { target_id?: string | null };
  const targetId = diff.target_id ?? '';
  if (row.tool === 'create_control') {
    return { method: 'POST', url: `/api/plans/${row.plan_id}/controls` };
  }
  if (row.tool === 'update_control_metadata') {
    return { method: 'PATCH', url: `/api/plans/${row.plan_id}/controls/${targetId}` };
  }
  return { method: 'PUT', url: `/api/plans/${row.plan_id}/occurrences/${targetId}/status` };
}

/**
 * Applies an approved proposal by injecting the exact target business route
 * under the private context (source = mcp, proposal_id). Plan mutations verify
 * and consume the proposal inside their own transaction; for the others
 * (creating a plan or a clause, cloning a year, clause links) the proposal is
 * marked applied right after, still under the exclusive operation gate.
 * Replaying an applied proposal returns its stored result without a second
 * mutation.
 */
export async function approveProposal(
  runtime: Runtime,
  app: FastifyInstance,
  id: string,
): Promise<unknown> {
  return runtime.gate.runExclusive(async () => {
    const row = getProposalRow(runtime, id);
    if (row.state === 'applied') return row.result_json ? JSON.parse(row.result_json) : null;
    if (row.state !== 'pending')
      throw new AppError(409, 'proposal_not_pending', 'Proposal is not pending');
    if (row.engine_epoch !== runtime.engineEpoch) {
      throw new AppError(409, 'proposal_stale', 'Proposal belongs to a previous epoch');
    }
    if (Date.parse(row.expires_at) <= Date.parse(runtime.clock.nowUtc())) {
      throw new AppError(409, 'proposal_expired', 'Proposal expired');
    }
    if (row.plan_id) {
      const plan = planInScope(runtime.db.db, row.plan_id);
      if (row.base_plan_revision !== plan.data_revision) {
        throw new AppError(409, 'proposal_stale', 'Business data changed since proposal');
      }
    }

    const payload = JSON.parse(row.normalized_arguments_json) as Record<string, unknown>;
    if (hash(payload) !== row.arguments_hash) {
      throw new AppError(409, 'proposal_tampered', 'Proposal arguments were altered');
    }

    const target = targetRoute(row);
    const response = await runWithPrivateContext(
      { source: 'mcp', operationId: randomUUID(), proposalId: id },
      async () =>
        await app.inject({
          method: target.method,
          url: target.url,
          payload,
          headers: { host: `${runtime.config.host}:${runtime.config.port}` },
        }),
    );
    if (response.statusCode >= 400) {
      const body = response.json() as { error?: { code?: string; message?: string } };
      throw new AppError(
        response.statusCode,
        body.error?.code ?? 'backend_error',
        body.error?.message ?? 'Approval failed',
      );
    }
    const result = response.json() as unknown;
    runtime.db.db
      .prepare(
        "UPDATE mcp_proposals SET state = 'applied', result_json = ?, updated_at = ? WHERE id = ? AND state = 'pending'",
      )
      .run(JSON.stringify(result ?? null), runtime.clock.nowUtc(), id);
    return result;
  });
}
