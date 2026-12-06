import { describe, expect, it } from 'vitest';
import { toolCatalog } from '../../src/mcp/catalog';
import { DEFAULT_LIMITS, runSandboxed, SandboxError } from '../../src/mcp/code-mode/sandbox';
import { declarations } from '../../src/mcp/code-mode/typescript';
import { defaultMcpPolicy } from '../../src/server/mcp/policy-store';

const fast = { ...DEFAULT_LIMITS, timeoutMs: 1_000 };

describe('Code Mode sandbox', () => {
  it('runs async code against the host API and returns the value and logs', async () => {
    const seen: unknown[] = [];
    const result = await runSandboxed(
      `const page = await centurion.list_plans({ page: 1 });
       console.log('plans', page.items.length);
       return page.items.map((plan) => plan.name);`,
      ['list_plans'],
      async (name, args) => {
        seen.push({ name, args });
        return { items: [{ name: 'Plan 2028' }, { name: 'Plan 2027' }] };
      },
      fast,
    );
    expect(result).toEqual({
      ok: true,
      value: ['Plan 2028', 'Plan 2027'],
      logs: ['plans 2'],
      calls: 1,
    });
    expect(seen).toEqual([{ name: 'list_plans', args: { page: 1 } }]);
  });

  it('gives the code no ambient capability', async () => {
    const result = await runSandboxed(
      `return [typeof require, typeof process, typeof fetch, typeof setTimeout, typeof globalThis.__dirname, Object.keys(centurion)];`,
      ['get_plan'],
      async () => null,
      fast,
    );
    expect(result).toMatchObject({
      ok: true,
      value: ['undefined', 'undefined', 'undefined', 'undefined', 'undefined', ['get_plan']],
    });
  });

  it('exposes host errors as catchable codes only', async () => {
    const result = await runSandboxed(
      `try { await centurion.get_plan({ plan_id: 'x' }); } catch (error) { return [error.name, error.message]; }`,
      ['get_plan'],
      async () => {
        throw new SandboxError('not_found');
      },
      fast,
    );
    expect(result).toMatchObject({ ok: true, value: ['CenturionError', 'not_found'] });

    const leaked = await runSandboxed(
      `await centurion.get_plan({});`,
      ['get_plan'],
      async () => {
        throw new Error('/secret/path/centurion.sqlite');
      },
      fast,
    );
    expect(leaked).toMatchObject({ ok: false, error: 'CenturionError: request_failed' });
  });

  it('stops infinite loops, runaway calls, memory bombs and oversized results', async () => {
    expect(await runSandboxed('while (true) {}', [], async () => null, fast)).toMatchObject({
      ok: false,
      error: 'timeout',
    });
    expect(
      await runSandboxed('await new Promise(() => {});', [], async () => null, {
        ...fast,
        timeoutMs: 200,
      }),
    ).toMatchObject({ ok: false, error: 'timeout' });

    const calls = await runSandboxed(
      `for (let i = 0; i < 100; i++) await centurion.list_plans({});`,
      ['list_plans'],
      async () => ({ items: [] }),
      fast,
    );
    expect(calls).toMatchObject({ ok: false, error: 'CenturionError: too_many_calls' });
    expect(calls.calls).toBe(DEFAULT_LIMITS.maxHostCalls + 1);

    const memory = await runSandboxed(
      `const a = []; while (true) a.push('x'.repeat(1 << 20));`,
      [],
      async () => null,
      { ...fast, timeoutMs: 5_000 },
    );
    expect(memory.ok).toBe(false);

    expect(
      await runSandboxed(`return 'x'.repeat(300 * 1024);`, [], async () => null, fast),
    ).toMatchObject({
      ok: false,
      error: 'result_too_large',
    });
  });

  it('isolates runs from each other', async () => {
    await runSandboxed('globalThis.leak = 42; return 1;', [], async () => null, fast);
    expect(
      await runSandboxed('return typeof globalThis.leak;', [], async () => null, fast),
    ).toMatchObject({
      ok: true,
      value: 'undefined',
    });
  });
});

describe('Code Mode declarations', () => {
  it('describes exactly the operations allowed by the policy as TypeScript', () => {
    const readOnly = declarations(toolCatalog(defaultMcpPolicy()));
    expect(readOnly).toContain('declare const centurion: {');
    expect(readOnly).toContain('list_plans(input: {');
    expect(readOnly).toContain('plan_id: string /* uuid */;');
    expect(readOnly).toContain('page_size?: number;');
    expect(readOnly).toContain('generate_report_pdf(');
    expect(readOnly).not.toContain('create_control(');

    const withWrites = declarations(
      toolCatalog({ ...defaultMcpPolicy(), write_create_enabled: true }),
    );
    expect(withWrites).toContain('create_control(');
    expect(withWrites).toContain('(creates a proposal)');
  });
});
