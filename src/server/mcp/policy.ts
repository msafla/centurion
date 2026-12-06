import { z } from 'zod';
import {
  ControlListFilterSchema,
  type FilterInput,
  FilterInputSchema,
  ReferentialSlugSchema,
  requiredText,
} from '../../shared/schemas';
import { AppError, parseInput } from '../http/errors';

/**
 * Every business operation of CENTURION is reachable through MCP. Reads run
 * directly; every write only creates a proposal that a human approves in the
 * UI. Administration (users, API tokens, backups and restore, MCP permissions,
 * approving proposals) is deliberately out of reach.
 */

export const READ_ONLY_TOOLS = [
  'list_plans',
  'get_plan',
  'list_controls',
  'get_control',
  'list_occurrences',
  'get_summary',
  'get_trends',
  'list_clauses',
  'list_referentials',
  'search_controls',
  'get_control_history',
  'get_report',
  'list_evidence',
  'list_proposals',
  'get_proposal',
] as const;

export const EXPORT_TOOLS = ['export_controls_csv', 'generate_report_pdf'] as const;

export const READ_TOOLS = [...READ_ONLY_TOOLS, ...EXPORT_TOOLS] as const;

export const WRITE_TOOLS = [
  'create_plan',
  'update_plan',
  'clone_plan',
  'create_control',
  'duplicate_control',
  'update_control_metadata',
  'change_schedule',
  'archive_control',
  'set_control_clauses',
  'create_clause',
  'set_occurrence',
] as const;

export type ReadTool = (typeof READ_TOOLS)[number];
export type WriteTool = (typeof WRITE_TOOLS)[number];
export type McpToolName = ReadTool | WriteTool;
export const ALL_TOOLS: McpToolName[] = [...READ_TOOLS, ...WRITE_TOOLS];

/** Permission switches of Settings → MCP permissions (columns of `mcp_policy`). */
export type McpPermission =
  | 'read_enabled'
  | 'exports_enabled'
  | 'write_plans_enabled'
  | 'write_create_enabled'
  | 'write_update_enabled'
  | 'write_clauses_enabled'
  | 'write_set_occurrence_enabled';

export const TOOL_PERMISSION: Record<McpToolName, McpPermission> = {
  list_plans: 'read_enabled',
  get_plan: 'read_enabled',
  list_controls: 'read_enabled',
  get_control: 'read_enabled',
  list_occurrences: 'read_enabled',
  get_summary: 'read_enabled',
  get_trends: 'read_enabled',
  list_clauses: 'read_enabled',
  list_referentials: 'read_enabled',
  search_controls: 'read_enabled',
  get_control_history: 'read_enabled',
  get_report: 'read_enabled',
  list_evidence: 'read_enabled',
  list_proposals: 'read_enabled',
  get_proposal: 'read_enabled',
  export_controls_csv: 'exports_enabled',
  generate_report_pdf: 'exports_enabled',
  create_plan: 'write_plans_enabled',
  update_plan: 'write_plans_enabled',
  clone_plan: 'write_plans_enabled',
  create_control: 'write_create_enabled',
  duplicate_control: 'write_create_enabled',
  update_control_metadata: 'write_update_enabled',
  change_schedule: 'write_update_enabled',
  archive_control: 'write_update_enabled',
  set_control_clauses: 'write_clauses_enabled',
  create_clause: 'write_clauses_enabled',
  set_occurrence: 'write_set_occurrence_enabled',
};

const Uuid = z.string().uuid();
const Pagination = {
  page: z.number().int().min(1).optional(),
  page_size: z.number().int().min(1).max(100).optional(),
};

const ListPlansArgs = z.object(Pagination).strict();
const GetPlanArgs = z.object({ plan_id: Uuid }).strict();
const ListControlsArgs = z
  .object({ plan_id: Uuid, filters: ControlListFilterSchema.optional(), ...Pagination })
  .strict();
const GetControlArgs = z.object({ plan_id: Uuid, control_id: Uuid }).strict();
const ListOccurrencesArgs = z
  .object({ plan_id: Uuid, filters: FilterInputSchema.optional(), ...Pagination })
  .strict();
const SummaryArgs = z.object({ plan_id: Uuid, filters: FilterInputSchema.optional() }).strict();
const TrendsArgs = z.object({ filters: FilterInputSchema.optional() }).strict();
const ListClausesArgs = z.object({ referential: ReferentialSlugSchema.optional() }).strict();
const EmptyArgs = z.object({}).strict();
const SearchArgs = z.object({ query: requiredText(120) }).strict();
const HistoryArgs = z.object({ plan_id: Uuid, control_id: Uuid, ...Pagination }).strict();
const ReportArgs = z
  .object({ plan_id: Uuid, filters: FilterInputSchema.optional(), ...Pagination })
  .strict();
const EvidenceArgs = z.object({ plan_id: Uuid, occurrence_id: Uuid }).strict();
const ProposalArgs = z.object({ proposal_id: Uuid }).strict();
const ExportArgs = z.object({ plan_id: Uuid, filters: FilterInputSchema.optional() }).strict();

export type ResolvedCall =
  | { kind: 'api'; method: 'GET'; url: string }
  | { kind: 'artifact'; artifact: 'csv' | 'pdf'; planId: string; filter: FilterInput }
  | { kind: 'proposal'; tool: WriteTool; payload: unknown }
  | { kind: 'consult'; tool: WriteTool | null; proposalId: string };

function query(params: Record<string, unknown>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue;
    search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : '';
}

function page(parsed: { page?: number; page_size?: number }) {
  return { page: parsed.page ?? 1, page_size: parsed.page_size ?? 50 };
}

function get(url: string): ResolvedCall {
  return { kind: 'api', method: 'GET', url };
}

export function isWriteTool(tool: string): tool is WriteTool {
  return (WRITE_TOOLS as readonly string[]).includes(tool);
}

export function resolveTool(tool: string, args: unknown): ResolvedCall {
  if (!ALL_TOOLS.includes(tool as McpToolName)) {
    throw new AppError(422, 'unknown_tool', 'Unknown tool');
  }

  if (isWriteTool(tool)) {
    const record = (args ?? {}) as Record<string, unknown>;
    if (typeof record.proposal_id === 'string' && Object.keys(record).length === 1) {
      return { kind: 'consult', tool, proposalId: parseInput(ProposalArgs, args).proposal_id };
    }
    // Arguments are validated, per tool, when the proposal is prepared.
    return { kind: 'proposal', tool, payload: args };
  }

  switch (tool as ReadTool) {
    case 'list_plans':
      return get(`/api/plans${query(page(parseInput(ListPlansArgs, args)))}`);
    case 'get_plan':
      return get(`/api/plans/${parseInput(GetPlanArgs, args).plan_id}`);
    case 'list_controls': {
      const parsed = parseInput(ListControlsArgs, args);
      return get(
        `/api/plans/${parsed.plan_id}/controls${query({ ...(parsed.filters ?? {}), ...page(parsed) })}`,
      );
    }
    case 'get_control': {
      const parsed = parseInput(GetControlArgs, args);
      return get(`/api/plans/${parsed.plan_id}/controls/${parsed.control_id}`);
    }
    case 'list_occurrences': {
      const parsed = parseInput(ListOccurrencesArgs, args);
      return get(
        `/api/plans/${parsed.plan_id}/occurrences${query({ ...(parsed.filters ?? {}), ...page(parsed) })}`,
      );
    }
    case 'get_summary': {
      const parsed = parseInput(SummaryArgs, args);
      return get(`/api/plans/${parsed.plan_id}/summary${query({ ...(parsed.filters ?? {}) })}`);
    }
    case 'get_trends': {
      const parsed = parseInput(TrendsArgs, args);
      return get(`/api/trends${query({ ...(parsed.filters ?? {}) })}`);
    }
    case 'list_clauses': {
      const parsed = parseInput(ListClausesArgs, args);
      return get(`/api/clauses${query({ referential: parsed.referential })}`);
    }
    case 'list_referentials':
      parseInput(EmptyArgs, args);
      return get('/api/referentials');
    case 'search_controls':
      return get(`/api/search${query({ q: parseInput(SearchArgs, args).query })}`);
    case 'get_control_history': {
      const parsed = parseInput(HistoryArgs, args);
      return get(
        `/api/plans/${parsed.plan_id}/controls/${parsed.control_id}/audit-events${query(page(parsed))}`,
      );
    }
    case 'get_report': {
      const parsed = parseInput(ReportArgs, args);
      return get(
        `/api/plans/${parsed.plan_id}/report${query({ ...(parsed.filters ?? {}), ...page(parsed) })}`,
      );
    }
    case 'list_evidence': {
      const parsed = parseInput(EvidenceArgs, args);
      return get(`/api/plans/${parsed.plan_id}/occurrences/${parsed.occurrence_id}/evidence`);
    }
    case 'list_proposals':
      return get(`/api/mcp-proposals${query(page(parseInput(ListPlansArgs, args)))}`);
    case 'get_proposal':
      return {
        kind: 'consult',
        tool: null,
        proposalId: parseInput(ProposalArgs, args).proposal_id,
      };
    case 'export_controls_csv':
    case 'generate_report_pdf': {
      const parsed = parseInput(ExportArgs, args);
      return {
        kind: 'artifact',
        artifact: tool === 'export_controls_csv' ? 'csv' : 'pdf',
        planId: parsed.plan_id,
        filter: parsed.filters ?? {},
      };
    }
  }
}
