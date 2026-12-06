import { z } from 'zod';
import { TOOL_PERMISSION, type WriteTool } from '../server/mcp/policy';
import type { McpPolicy } from '../server/mcp/policy-store';
import { WRITE_ARGUMENTS } from '../server/mcp/write-arguments';
import {
  AuditDtoSchema,
  ClauseDtoSchema,
  ConformiteSchema,
  type ControlDto,
  ControlDtoSchema,
  ControlListFilterSchema,
  FilterInputSchema,
  type OccurrenceDto,
  OccurrenceStateSchema,
  PlanDtoSchema,
  ReferentialDtoSchema,
  ReferentialSlugSchema,
} from '../shared/schemas';
import type { BackendClient } from './backend-client';
import type { AdapterLimitKind } from './rate-limit';
import { projectMcpOutput } from './sanitize';

const RateSchema = z.object({
  numerator: z.number(),
  denominator: z.number(),
  value: z.number().nullable(),
});

const ControlSummarySchema = z.object({
  id: z.string(),
  code: z.string(),
  title: z.string(),
  referentials: z.array(z.string()),
  automated: z.boolean(),
  status: z.enum(['active', 'archived']),
});

const OccurrenceSummarySchema = z.object({
  id: z.string(),
  control_id: z.string(),
  occurrence_date: z.string(),
  state: OccurrenceStateSchema,
  code: z.string(),
  title: z.string(),
  referentials: z.array(z.string()),
  automated: z.boolean(),
  fait: z.boolean().nullable(),
  conformite: ConformiteSchema.nullable(),
});

const PageSchema = <T extends z.ZodType>(item: T) =>
  z.object({ items: z.array(item), page: z.number(), page_size: z.number(), total: z.number() });

const ArtifactSchema = z.object({
  export_id: z.string(),
  filename: z.string(),
  mime_type: z.string(),
  size_bytes: z.number(),
  expires_at: z.string(),
});

const ReferentialSummarySchema = z.object({
  referential: z.object({ slug: z.string(), label: z.string() }),
  counts: z.record(z.string(), z.number()),
  realization_rate: RateSchema,
  conformity_rate: RateSchema,
});

const ClauseSummarySchema = z.object({
  clause: z.object({
    id: z.string(),
    code: z.string(),
    referential: z.string().nullable(),
  }),
  counts: z.record(z.string(), z.number()),
  realization_rate: RateSchema,
  conformity_rate: RateSchema,
});

const SummarySchema = z.object({
  counts: z.record(z.string(), z.number()),
  realization_rate: RateSchema,
  conformity_rate: RateSchema,
  automation_rate: RateSchema,
  by_referentiel: z.array(ReferentialSummarySchema),
  by_clause: z.array(ClauseSummarySchema),
});

const TrendPointSchema = z.object({
  plan_id: z.string(),
  year: z.number(),
  name: z.string(),
  summary: SummarySchema,
});

const ReportRowSchema = OccurrenceSummarySchema.extend({
  completed_date: z.string().nullable(),
  comment: z.string().nullable(),
  evidence_ref: z.string().nullable(),
});

const ReportSchema = z.object({
  plan: PlanDtoSchema,
  generated_at: z.string(),
  summary: SummarySchema,
  rows: z.object({
    items: z.array(ReportRowSchema),
    page: z.number(),
    page_size: z.number(),
    total: z.number(),
  }),
});

const PaginationInput = {
  page: z.number().int().min(1).optional(),
  page_size: z.number().int().min(1).max(100).optional(),
};

const ProposalSchema = z.object({
  id: z.string(),
  tool: z.string(),
  plan_id: z.string().nullable(),
  target_id: z.string().nullable(),
  state: z.string(),
  expires_at: z.string(),
  diff: z.object({ before: z.unknown(), after: z.unknown() }),
  result: z.unknown().nullable(),
});

const ProposalConsultInput = z.object({ proposal_id: z.string().uuid() }).strict();

const SearchHitSchema = z.object({
  control_id: z.string(),
  plan_id: z.string(),
  plan_year: z.number(),
  plan_name: z.string(),
  code: z.string(),
  title: z.string(),
  status: z.string(),
});

const EvidenceSchema = z.object({
  id: z.string(),
  occurrence_id: z.string(),
  original_name: z.string(),
  mime_type: z.string(),
  size_bytes: z.number(),
  sha256: z.string(),
  created_at: z.string(),
});

function controlSummary(control: ControlDto) {
  return {
    id: control.id,
    code: control.code,
    title: control.title,
    referentials: control.referentials,
    automated: control.automated,
    status: control.status,
  };
}

function occurrenceSummary(occurrence: OccurrenceDto) {
  return {
    id: occurrence.id,
    control_id: occurrence.control_id,
    occurrence_date: occurrence.occurrence_date,
    state: occurrence.state,
    code: occurrence.control.code,
    title: occurrence.control.title,
    referentials: occurrence.control.referentials,
    automated: occurrence.control.automated,
    fait: occurrence.realization?.fait ?? null,
    conformite: occurrence.realization?.conformite ?? null,
  };
}

function reportRow(occurrence: OccurrenceDto) {
  return {
    ...occurrenceSummary(occurrence),
    completed_date: occurrence.realization?.completed_date ?? null,
    comment: occurrence.realization?.comment ?? null,
    evidence_ref: occurrence.realization?.evidence_ref ?? null,
  };
}

export interface ToolOutput {
  status: string;
  data: unknown;
  sanitized_fields: string[];
}

/**
 * One MCP operation, shared by the classic tool list and Code Mode. Inputs are
 * validated against `inputSchema` (strict), outputs are projected through
 * `outputSchema` and sanitized before they reach the host.
 */
export interface ToolDef {
  name: string;
  description: string;
  inputSchema: z.ZodType;
  outputSchema: z.ZodType;
  limit: AdapterLimitKind;
  readOnly: boolean;
  run(client: BackendClient, args: unknown): Promise<ToolOutput>;
}

function projected(
  name: string,
  description: string,
  inputSchema: z.ZodType,
  outputSchema: z.ZodType,
  options: { limit?: AdapterLimitKind; transform?: (raw: unknown) => unknown } = {},
): ToolDef {
  const limit = options.limit ?? 'call';
  return {
    name,
    description,
    inputSchema,
    outputSchema,
    limit,
    readOnly: limit === 'call',
    async run(client, args) {
      const raw = await client.dispatch(name, args);
      const value = options.transform ? options.transform(raw) : raw;
      const { data, sanitized_fields } = projectMcpOutput(value, outputSchema);
      return { status: 'ok', data, sanitized_fields };
    },
  };
}

type Page<T> = { items: T[]; page: number; page_size: number; total: number };

const READ_DEFS: ToolDef[] = [
  projected(
    'list_plans',
    'List the annual plans, most recent first.',
    z.object(PaginationInput).strict(),
    PageSchema(PlanDtoSchema),
  ),
  projected(
    'get_plan',
    'Get one plan by id.',
    z.object({ plan_id: z.string().uuid() }).strict(),
    PlanDtoSchema,
  ),
  projected(
    'list_controls',
    'List controls of a plan as bounded summaries.',
    z
      .object({
        plan_id: z.string().uuid(),
        filters: ControlListFilterSchema.optional(),
        ...PaginationInput,
      })
      .strict(),
    PageSchema(ControlSummarySchema),
    {
      transform: (raw) => {
        const page = raw as Page<ControlDto>;
        return { ...page, items: page.items.map(controlSummary) };
      },
    },
  ),
  projected(
    'get_control',
    'Get the full definition of one control.',
    z.object({ plan_id: z.string().uuid(), control_id: z.string().uuid() }).strict(),
    ControlDtoSchema,
  ),
  projected(
    'list_occurrences',
    'List occurrences of a plan as bounded summaries.',
    z
      .object({
        plan_id: z.string().uuid(),
        filters: FilterInputSchema.optional(),
        ...PaginationInput,
      })
      .strict(),
    PageSchema(OccurrenceSummarySchema),
    {
      transform: (raw) => {
        const page = raw as Page<OccurrenceDto>;
        return { ...page, items: page.items.map(occurrenceSummary) };
      },
    },
  ),
  projected(
    'get_summary',
    'Get aggregate counts and rates for a plan.',
    z.object({ plan_id: z.string().uuid(), filters: FilterInputSchema.optional() }).strict(),
    SummarySchema,
  ),
  projected(
    'get_trends',
    'Get one trend point per annual plan (summary counts and rates, including clause coverage), with optional occurrence filters.',
    z.object({ filters: FilterInputSchema.optional() }).strict(),
    z.array(TrendPointSchema),
  ),
  projected(
    'list_clauses',
    'List the clauses available for manual mapping, optionally filtered by referential slug.',
    z.object({ referential: ReferentialSlugSchema.optional() }).strict(),
    z.array(ClauseDtoSchema),
  ),
  projected(
    'list_referentials',
    'List the referential catalogue (slug and label). Unknown slugs used in a control are created on the fly.',
    z.object({}).strict(),
    z.array(ReferentialDtoSchema),
  ),
  projected(
    'search_controls',
    'Search controls of every plan by code, title or description (at most 50 results, archived included).',
    z.object({ query: z.string().min(1).max(120) }).strict(),
    z.array(SearchHitSchema),
  ),
  projected(
    'get_control_history',
    'Get the audit history of a control (who changed what, when, before and after), most recent first.',
    z
      .object({ plan_id: z.string().uuid(), control_id: z.string().uuid(), ...PaginationInput })
      .strict(),
    PageSchema(AuditDtoSchema),
  ),
  projected(
    'get_report',
    'Get the report of a plan: summary plus a page of filtered occurrences with their outcome, comment and evidence reference.',
    z
      .object({
        plan_id: z.string().uuid(),
        filters: FilterInputSchema.optional(),
        ...PaginationInput,
      })
      .strict(),
    ReportSchema,
    {
      transform: (raw) => {
        const report = raw as {
          plan: unknown;
          generated_at: string;
          summary: unknown;
          rows: Page<OccurrenceDto>;
        };
        return {
          plan: report.plan,
          generated_at: report.generated_at,
          summary: report.summary,
          rows: { ...report.rows, items: report.rows.items.map(reportRow) },
        };
      },
    },
  ),
  projected(
    'list_evidence',
    'List the evidence files attached to an occurrence (metadata only).',
    z.object({ plan_id: z.string().uuid(), occurrence_id: z.string().uuid() }).strict(),
    z.array(EvidenceSchema),
  ),
  projected(
    'list_proposals',
    'List MCP write proposals and their state (pending, applied, rejected, expired), most recent first.',
    z.object(PaginationInput).strict(),
    PageSchema(ProposalSchema),
  ),
  projected(
    'get_proposal',
    'Get one write proposal by id, with its diff and, once applied, its result.',
    z.object({ proposal_id: z.string().uuid() }).strict(),
    ProposalSchema,
    { transform: (raw) => (raw as { data: unknown }).data },
  ),
];

const EXPORT_DEFS: ToolDef[] = [
  projected(
    'export_controls_csv',
    'Generate a bounded CSV artifact of filtered occurrences and return its metadata. This writes a file under the instance data directory.',
    z.object({ plan_id: z.string().uuid(), filters: FilterInputSchema.optional() }).strict(),
    ArtifactSchema,
    { limit: 'export' },
  ),
  projected(
    'generate_report_pdf',
    'Generate a bounded PDF report artifact and return its metadata. This writes a file under the instance data directory.',
    z.object({ plan_id: z.string().uuid(), filters: FilterInputSchema.optional() }).strict(),
    ArtifactSchema,
    { limit: 'export' },
  ),
];

/** First call creates a proposal; it never mutates business data. */
function proposal(name: string, description: string, inputSchema: z.ZodType): ToolDef {
  return {
    name,
    description,
    inputSchema,
    outputSchema: ProposalSchema,
    limit: 'write',
    readOnly: false,
    async run(client, args) {
      const raw = (await client.dispatch(name, args)) as { status?: string; data: unknown };
      const { data, sanitized_fields } = projectMcpOutput(raw.data, ProposalSchema);
      return { status: raw.status ?? 'ok', data, sanitized_fields };
    },
  };
}

const WRITE_DESCRIPTIONS: Record<WriteTool, string> = {
  create_plan: 'Propose creating the annual plan of a year (one plan per year).',
  update_plan: 'Propose renaming a plan or changing its perimeter.',
  clone_plan: "Propose creating next year's plan with a copy of the active controls of this one.",
  create_control: 'Propose creating a control; its occurrences are generated from its schedule.',
  duplicate_control:
    'Propose copying a control under a new code, with the same definition and schedule.',
  update_control_metadata:
    'Propose updating a control definition (title, description, reference, domain, owner, method, expected evidence, referentials, automation). Code, schedule and status have their own operations.',
  change_schedule:
    'Propose changing a control schedule from an effective date: open occurrences after it are superseded and new ones created. The diff shows the counts.',
  archive_control:
    'Propose archiving a control from an effective date; its open occurrences from that date are superseded, completed ones are kept.',
  set_control_clauses: 'Propose replacing the clauses linked to a control (list of clause ids).',
  create_clause: 'Propose creating a clause (code, title, optional referential slug).',
  set_occurrence:
    'Propose recording an occurrence outcome (done or not, conformity, completion date, comment, evidence reference).',
};

const WRITE_DEFS: ToolDef[] = (Object.keys(WRITE_DESCRIPTIONS) as WriteTool[]).map((name) =>
  proposal(
    name,
    `${WRITE_DESCRIPTIONS[name]} Returns a proposal: nothing changes until a person approves it in the CENTURION UI. Pass { proposal_id } alone to consult a proposal of this operation.`,
    z.union([ProposalConsultInput, WRITE_ARGUMENTS[name]]),
  ),
);

/** Exactly the operations permitted by the persisted MCP policy, in a stable order. */
export function toolCatalog(policy: McpPolicy): ToolDef[] {
  return [...READ_DEFS, ...EXPORT_DEFS, ...WRITE_DEFS].filter(
    (def) => policy[TOOL_PERMISSION[def.name as keyof typeof TOOL_PERMISSION]],
  );
}
