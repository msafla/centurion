import { AsyncLocalStorage } from 'node:async_hooks';

export type PrivateContext = {
  source: 'mcp';
  operationId: string;
  proposalId?: string;
};

/**
 * Private, unforgeable request context. It can only be created by
 * `runWithPrivateContext` inside the backend process; no header or body can
 * set it. Guards and audit writers read the source from here.
 */
export const privateContext = new AsyncLocalStorage<PrivateContext>();

export function runWithPrivateContext<T>(context: PrivateContext, fn: () => T): T {
  return privateContext.run(context, fn);
}

export type Actor = {
  /** Stable label written to the audit log (user display name and subject, or `local`). */
  label: string;
};

/** Identity of the HTTP caller, set once per request by the auth hook. */
export const actorContext = new AsyncLocalStorage<Actor>();

/** Audit label for the current operation. */
export function currentActor(source: string): string {
  if (privateContext.getStore()?.source === 'mcp') return 'mcp';
  return actorContext.getStore()?.label ?? (source === 'system' ? 'system' : 'local');
}

export function currentSource(): 'api' | 'mcp' {
  return privateContext.getStore()?.source ?? 'api';
}
