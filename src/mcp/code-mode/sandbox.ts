import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';

export interface SandboxLimits {
  /** Wall-clock budget for the whole execution, host calls included. */
  timeoutMs: number;
  memoryBytes: number;
  stackBytes: number;
  maxHostCalls: number;
  maxLogBytes: number;
  maxResultBytes: number;
}

export const DEFAULT_LIMITS: SandboxLimits = {
  timeoutMs: 15_000,
  memoryBytes: 32 * 1024 * 1024,
  stackBytes: 512 * 1024,
  maxHostCalls: 50,
  maxLogBytes: 16 * 1024,
  maxResultBytes: 256 * 1024,
};

/** Error raised to the sandboxed code; only its code string crosses the boundary. */
export class SandboxError extends Error {}

export type HostCall = (name: string, args: unknown) => Promise<unknown>;

export type SandboxResult =
  | { ok: true; value: unknown; logs: string[]; calls: number }
  | { ok: false; error: string; logs: string[]; calls: number };

type WorkerMessage =
  | { type: 'log'; line: string }
  | { type: 'call'; id: number; name: string; args: string }
  | { type: 'done'; ok: true; value: string }
  | { type: 'done'; ok: false; error: string };

/** Bundled build: dist/mcp/code-mode/sandbox-worker.js; from source: the .ts next to this file. */
function workerUrl(): URL {
  const candidates = [
    new URL('./code-mode/sandbox-worker.js', import.meta.url),
    new URL('./sandbox-worker.js', import.meta.url),
    new URL('./sandbox-worker.ts', import.meta.url),
  ];
  const found = candidates.find(
    (url) => url.protocol === 'file:' && existsSync(fileURLToPath(url)),
  );
  if (!found) throw new Error('sandbox_unavailable');
  return found;
}

/**
 * Runs untrusted JavaScript in QuickJS (WebAssembly) inside a dedicated worker
 * thread. The code has no `require`, `process`, filesystem, network or timers:
 * its only capability is `centurion.<tool>(input)`, answered here by `host`.
 * The worker is terminated at the deadline, so a runaway script cannot block
 * the MCP server, and each run starts from a fresh VM.
 */
export function runSandboxed(
  code: string,
  toolNames: string[],
  host: HostCall,
  limits: SandboxLimits = DEFAULT_LIMITS,
): Promise<SandboxResult> {
  const logs: string[] = [];
  let logBytes = 0;
  let calls = 0;

  return new Promise<SandboxResult>((resolve) => {
    let settled = false;
    const worker = new Worker(workerUrl(), {
      workerData: {
        code,
        toolNames,
        deadline: Date.now() + limits.timeoutMs,
        memoryBytes: limits.memoryBytes,
        stackBytes: limits.stackBytes,
      },
      resourceLimits: { maxOldGenerationSizeMb: 64, maxYoungGenerationSizeMb: 16, stackSizeMb: 4 },
      stdout: true,
      stderr: true,
    });

    const end = (result: SandboxResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      void worker.terminate();
      resolve(result);
    };
    const fail = (error: string) => end({ ok: false, error, logs, calls });
    const timer = setTimeout(() => fail('timeout'), limits.timeoutMs);

    const reply = (
      id: number,
      outcome: { ok: true; value: string } | { ok: false; error: string },
    ) => {
      if (!settled) worker.postMessage({ type: 'reply', id, ...outcome });
    };

    worker.on('message', (message: WorkerMessage) => {
      if (settled) return;
      switch (message.type) {
        case 'log': {
          if (logBytes >= limits.maxLogBytes) return;
          const room = limits.maxLogBytes - logBytes;
          const kept =
            message.line.length > room ? `${message.line.slice(0, room)}…` : message.line;
          logBytes += kept.length;
          logs.push(kept);
          return;
        }
        case 'call': {
          calls += 1;
          if (calls > limits.maxHostCalls) {
            reply(message.id, { ok: false, error: 'too_many_calls' });
            return;
          }
          let args: unknown;
          try {
            args = JSON.parse(message.args);
          } catch {
            args = undefined;
          }
          host(message.name, args).then(
            (value) => reply(message.id, { ok: true, value: JSON.stringify(value ?? null) }),
            (error: unknown) =>
              reply(message.id, {
                ok: false,
                error: error instanceof SandboxError ? error.message : 'request_failed',
              }),
          );
          return;
        }
        case 'done': {
          if (!message.ok) {
            fail(message.error);
            return;
          }
          if (Buffer.byteLength(message.value, 'utf8') > limits.maxResultBytes) {
            fail('result_too_large');
            return;
          }
          end({ ok: true, value: JSON.parse(message.value) as unknown, logs, calls });
        }
      }
    });
    worker.on('error', () => fail('sandbox_crashed'));
    worker.on('exit', () => fail('sandbox_crashed'));
  });
}
