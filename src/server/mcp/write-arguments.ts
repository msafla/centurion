import { z } from 'zod';
import {
  ArchiveControlInputSchema,
  ClauseCreateInputSchema,
  ControlClausesInputSchema,
  CreateControlInputSchema,
  DuplicateControlInputSchema,
  PlanCreateInputSchema,
  PlanPatchInputSchema,
  ScheduleChangeInputSchema,
  StatusInputSchema,
  UpdateMetadataInputSchema,
} from '../../shared/schemas';
import type { WriteTool } from './policy';

const Uuid = z.string().uuid();
const NonEmptyPatch = UpdateMetadataInputSchema.refine((value) => Object.keys(value).length > 0, {
  message: 'empty_patch',
});

/** Input of each write operation; the adapter and the backend validate with it. */
export const WRITE_ARGUMENTS = {
  create_plan: PlanCreateInputSchema,
  update_plan: z.object({ plan_id: Uuid, input: PlanPatchInputSchema }).strict(),
  clone_plan: z.object({ plan_id: Uuid }).strict(),
  create_control: z.object({ plan_id: Uuid, input: CreateControlInputSchema }).strict(),
  duplicate_control: z
    .object({ plan_id: Uuid, control_id: Uuid })
    .extend(DuplicateControlInputSchema.shape)
    .strict(),
  update_control_metadata: z
    .object({ plan_id: Uuid, control_id: Uuid, input: NonEmptyPatch })
    .strict(),
  change_schedule: z
    .object({ plan_id: Uuid, control_id: Uuid, input: ScheduleChangeInputSchema })
    .strict(),
  archive_control: z
    .object({ plan_id: Uuid, control_id: Uuid })
    .extend(ArchiveControlInputSchema.shape)
    .strict(),
  set_control_clauses: z
    .object({ plan_id: Uuid, control_id: Uuid })
    .extend(ControlClausesInputSchema.shape)
    .strict(),
  create_clause: ClauseCreateInputSchema,
  set_occurrence: z
    .object({ plan_id: Uuid, occurrence_id: Uuid, input: StatusInputSchema })
    .strict(),
} satisfies Record<WriteTool, z.ZodType>;
