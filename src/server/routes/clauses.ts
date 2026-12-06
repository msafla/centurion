import type { FastifyInstance } from 'fastify';
import {
  ClauseCreateInputSchema as ClauseCreateSchema,
  ControlClausesInputSchema as ControlClauseSchema,
} from '../../shared/schemas';
import { controlInPlan } from '../db/scoping';
import { createClause, listClauses, setControlClauses } from '../domain/clauses';
import { parseInput } from '../http/errors';
import type { Runtime } from '../runtime';

export function registerClauseRoutes(app: FastifyInstance, runtime: Runtime): void {
  app.get('/api/clauses', async (request) => {
    const query = request.query as { referential?: string };
    return runtime.gate.runRead(() => listClauses(runtime.db.db, query.referential || undefined));
  });

  app.post('/api/clauses', async (request, reply) => {
    const input = parseInput(ClauseCreateSchema, request.body);
    const dto = await runtime.gate.runExclusive(() =>
      createClause(runtime.db.db, {
        referentialSlug: input.referential_slug ?? null,
        code: input.code,
        title: input.title,
        nowUtc: runtime.clock.nowUtc(),
      }),
    );
    return reply.status(201).send(dto);
  });

  app.put('/api/plans/:planId/controls/:controlId/clauses', async (request) => {
    const { planId, controlId } = request.params as { planId: string; controlId: string };
    const input = parseInput(ControlClauseSchema, request.body);
    return runtime.gate.runExclusive(() => {
      controlInPlan(runtime.db.db, planId, controlId);
      setControlClauses(runtime.db.db, controlId, input.clause_ids, runtime.clock.nowUtc());
      return { control_id: controlId, clause_ids: input.clause_ids };
    });
  });
}
