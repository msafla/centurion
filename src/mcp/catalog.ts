import { z } from 'zod';
import {
  ClauseDtoSchema,
  ConformiteSchema,
  ControlDtoSchema,
  ControlListFilterSchema,
  type ControlDto,
  CreateControlInputSchema,
  FilterInputSchema,
  type OccurrenceDto,
  OccurrenceStateSchema,
  PlanDtoSchema,
  ReferentialSlugSchema,
  StatusInputSchema,
  UpdateMetadataInputSchema,
} from '../shared/schemas';
import type { McpPolicy } from '../server/mcp/policy-store';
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

const PaginationInput = {
  page: z.number().int().min(1).optional(),
  page_size: z.number().int().min(1).max(100).optional(),
};

const ProposalSchema = z.object({
  id: z.string(),
  tool: z.string(),
  plan_id: z.string(),
  target_id: z.string().nullable(),
  state: z.string(),
  expires_at: z.string(),
  diff: z.object({ before: z.unknown(), after: z.unknown() }),
  result: z.unknown().nullable(),
});

const ProposalConsultInput = z.object({ proposal_id: z.string().uuid() }).strict();

const CreateControlInput = z.union([
  ProposalConsultInput,
  z.object({ plan_id: z.string().uuid(), input: CreateControlInputSchema }).strict(),
]);

const UpdateMetadataPatchSchema = UpdateMetadataInputSchema.refine(
  (value) => Object.keys(value).length > 0,
  { message: 'empty_patch' },
);

const UpdateControlMetadataInput = z.union([
  ProposalConsultInput,
  z
    .object({
      plan_id: z.string().uuid(),
      control_id: z.string().uuid(),
      input: UpdateMetadataPatchSchema,
    })
    .strict(),
]);

const SetOccurrenceInput = z.union([
  ProposalConsultInput,
  z
    .object({
      plan_id: z.string().uuid(),
      occurrence_id: z.string().uuid(),
      input: StatusInputSchema,
    })
    .strict(),
]);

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

/** Exactly the operations permitted by the persisted MCP policy, in a stable order. */
export function toolCatalog(policy: McpPolicy): ToolDef[] {
  const defs: ToolDef[] = [];
  if (policy.read_enabled) defs.push(...READ_DEFS);
  if (policy.exports_enabled) defs.push(...EXPORT_DEFS);
  if (policy.write_create_enabled) {
    defs.push(
      proposal(
        'create_control',
        'Propose creating a control. Returns a proposal that must be approved in the CENTURION UI before any data changes. Pass { proposal_id } to consult a proposal of this tool.',
        CreateControlInput,
      ),
    );
  }
  if (policy.write_update_enabled) {
    defs.push(
      proposal(
        'update_control_metadata',
        'Propose updating a control definition (code, planning and status are refused). Returns a proposal approved in the CENTURION UI. Pass { proposal_id } to consult it.',
        UpdateControlMetadataInput,
      ),
    );
  }
  if (policy.write_set_occurrence_enabled) {
    defs.push(
      proposal(
        'set_occurrence',
        'Propose recording an occurrence outcome. Returns a proposal approved in the CENTURION UI. Pass { proposal_id } to consult it.',
        SetOccurrenceInput,
      ),
    );
  }
  return defs;
}
