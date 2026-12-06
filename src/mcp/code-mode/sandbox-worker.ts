// Runs inside a worker thread: the parent can terminate it at any time, so a
// runaway script never blocks the MCP server's event loop. This file imports
// only packages (no relative module) so Node can also load it from source.
import { parentPort, workerData } from 'node:worker_threads';
import variant from '@jitl/quickjs-wasmfile-release-sync';
import {
  type QuickJSDeferredPromise,
  type QuickJSHandle,
  newQuickJSWASMModuleFromVariant,
  shouldInterruptAfterDeadline,
} from 'quickjs-emscripten-core';

interface Job {
  code: string;
  toolNames: string[];
  deadline: number;
  memoryBytes: number;
  stackBytes: number;
}

type Reply =
  | { type: 'reply'; id: number; ok: true; value: string }
  | { type: 'reply'; id: number; ok: false; error: string };

function requirePort() {
  if (!parentPort) throw new Error('sandbox-worker must run in a worker thread');
  return parentPort;
}
const port = requirePort();
const job = workerData as Job;

const module = await newQuickJSWASMModuleFromVariant(variant);
const runtime = module.newRuntime();
runtime.setMemoryLimit(job.memoryBytes);
runtime.setMaxStackSize(job.stackBytes);
runtime.setInterruptHandler(shouldInterruptAfterDeadline(job.deadline));
const vm = runtime.newContext();

let nextId = 0;
const pending = new Map<number, QuickJSDeferredPromise>();

const pump = () => {
  const jobs = runtime.executePendingJobs();
  if (jobs.error) jobs.error.dispose();
};

port.on('message', (message: Reply) => {
  const deferred = pending.get(message.id);
  if (!deferred) return;
  pending.delete(message.id);
  if (message.ok) {
    const handle = vm.newString(message.value);
    deferred.resolve(handle);
    handle.dispose();
  } else {
    const handle = vm.newError({ name: 'CenturionError', message: message.error });
    deferred.reject(handle);
    handle.dispose();
  }
  deferred.dispose();
  pump();
});

const logFn = vm.newFunction('__log', (line) => {
  port.postMessage({ type: 'log', line: vm.getString(line) });
});
vm.setProp(vm.global, '__log', logFn);
logFn.dispose();

const callFn = vm.newFunction('__call', (name, args) => {
  const id = nextId++;
  const deferred = vm.newPromise();
  pending.set(id, deferred);
  port.postMessage({ type: 'call', id, name: vm.getString(name), args: vm.getString(args) });
  return deferred.handle;
});
vm.setProp(vm.global, '__call', callFn);
callFn.dispose();

const prelude = `
  "use strict";
  const __fmt = (v) => typeof v === 'string' ? v : (() => { try { return JSON.stringify(v); } catch { return String(v); } })();
  globalThis.console = Object.freeze({
    log: (...a) => __log(a.map(__fmt).join(' ')),
    info: (...a) => __log(a.map(__fmt).join(' ')),
    warn: (...a) => __log(a.map(__fmt).join(' ')),
    error: (...a) => __log(a.map(__fmt).join(' ')),
  });
  const __api = {};
  for (const name of ${JSON.stringify(job.toolNames)}) {
    __api[name] = (input = {}) => __call(name, JSON.stringify(input)).then((text) => JSON.parse(text));
  }
  globalThis.centurion = Object.freeze(__api);
`;

function describe(handle: QuickJSHandle): string {
  try {
    const dumped = vm.dump(handle) as unknown;
    if (dumped && typeof dumped === 'object') {
      const { name, message } = dumped as { name?: unknown; message?: unknown };
      if (message === 'interrupted') return 'timeout';
      if (typeof message === 'string') {
        return `${typeof name === 'string' ? name : 'Error'}: ${message}`.slice(0, 500);
      }
    }
    return String(dumped).slice(0, 500);
  } catch {
    return 'execution_error';
  } finally {
    handle.dispose();
  }
}

function finish(result: { ok: true; value: string } | { ok: false; error: string }): void {
  port.postMessage({ type: 'done', ...result });
}

const setup = vm.evalCode(prelude, 'prelude.js');
if (setup.error) {
  setup.error.dispose();
  finish({ ok: false, error: 'sandbox_setup_failed' });
} else {
  setup.value.dispose();
  const wrapped = `(async () => {\n${job.code}\n})().then((v) => JSON.stringify(v === undefined ? null : v))`;
  const evaluated = vm.evalCode(wrapped, 'execute.js');
  if (evaluated.error) {
    finish({ ok: false, error: describe(evaluated.error) });
  } else {
    const settled = vm.resolvePromise(evaluated.value);
    evaluated.value.dispose();
    pump();
    const outcome = await settled;
    if (outcome.error) {
      finish({ ok: false, error: describe(outcome.error) });
    } else {
      const text = vm.getString(outcome.value);
      outcome.value.dispose();
      finish({ ok: true, value: text });
    }
  }
}
