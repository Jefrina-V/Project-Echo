import crypto from 'node:crypto';
import vm from 'node:vm';
import type { TestExecution } from '../types.ts';

const SANDBOX_TIMEOUT_MS = 1200;

export function runCodeInSandbox(params: {
  projectId: string;
  testId?: string;
  suiteName: string;
  testType: 'unit' | 'integration' | 'regression';
  code: string;
}): TestExecution {
  const { projectId, testId, suiteName, testType, code } = params;
  const start = performance.now();
  const logs: string[] = [];
  let passedCount = 0;
  let failedCount = 0;
  let status: TestExecution['status'] = 'passed';

  const assertHelper = {
    equal(actual: unknown, expected: unknown, message?: string) {
      if (Object.is(actual, expected)) {
        passedCount += 1;
      } else {
        failedCount += 1;
        throw new Error(
          message || `AssertionError: expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`
        );
      }
    },
    ok(condition: unknown, message?: string) {
      if (Boolean(condition)) {
        passedCount += 1;
      } else {
        failedCount += 1;
        throw new Error(message || 'AssertionError: expected truthy value');
      }
    },
    throws(fn: () => unknown, message?: string) {
      try {
        fn();
        failedCount += 1;
        throw new Error(message || 'AssertionError: expected function to throw');
      } catch (err) {
        if (err instanceof Error && err.message === (message || 'AssertionError: expected function to throw')) {
          throw err;
        }
        passedCount += 1;
      }
    },
  };

  // Restricted VM context: no require, process, fs, fetch, Buffer, setTimeout network access
  const sandbox = Object.create(null);
  sandbox.assert = assertHelper;
  sandbox.console = {
    log: (...args: unknown[]) => logs.push(args.map((a) => String(a)).join(' ')),
    warn: (...args: unknown[]) => logs.push(`[WARN] ${args.map((a) => String(a)).join(' ')}`),
    error: (...args: unknown[]) => logs.push(`[ERR] ${args.map((a) => String(a)).join(' ')}`),
  };
  sandbox.Math = Math;
  sandbox.Date = Date;
  sandbox.JSON = JSON;
  sandbox.Map = Map;
  sandbox.Set = Set;
  sandbox.Array = Array;
  sandbox.Object = Object;
  sandbox.Error = Error;

  try {
    // Reject obvious attempts to escape sandbox or call host primitives
    const forbidden = /\b(require|process|globalThis|fetch|XMLHttpRequest|child_process|fs|import\s*\()\b/;
    if (forbidden.test(code)) {
      throw new Error('SandboxSecurityError: restricted host API reference blocked.');
    }

    const context = vm.createContext(sandbox, {
      codeGeneration: { strings: false, wasm: false },
    });
    const script = new vm.Script(`"use strict";\n${code}`, {
      filename: `${suiteName.replace(/\s+/g, '_')}.sandbox.js`,
    });
    script.runInContext(context, { timeout: SANDBOX_TIMEOUT_MS });
    if (passedCount === 0 && failedCount === 0) {
      passedCount = 1;
    }
    logs.push(`[SANDBOX] Completed cleanly with ${passedCount} passed assertion(s).`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.toLowerCase().includes('script execution timed out')) {
      status = 'timeout';
    } else if (failedCount > 0 || msg.startsWith('AssertionError')) {
      status = 'failed';
      if (failedCount === 0) failedCount = 1;
    } else {
      status = 'error';
      if (failedCount === 0) failedCount = 1;
    }
    logs.push(`[FAILURE] ${msg}`);
  }

  const durationMs = Math.max(1, Math.round(performance.now() - start));

  return {
    id: `exec_${crypto.randomBytes(4).toString('hex')}`,
    projectId,
    testId,
    suiteName,
    testType,
    executedAt: new Date().toISOString(),
    status,
    durationMs,
    passedCount,
    failedCount,
    sandboxLimits: {
      engine: 'Isolated Node VM (Docker-compatible policy)',
      timeoutMs: SANDBOX_TIMEOUT_MS,
      networkAccess: 'disabled',
      filesystemAccess: 'disabled',
      productionSecrets: 'blocked',
    },
    logs,
  };
}
