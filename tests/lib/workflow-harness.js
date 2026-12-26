'use strict';
// workflow-harness.js — what every test of a Workflow-tool script shares: the assertions, the
// loader, and one fake of the Workflow runtime.
//
// A Workflow-tool script starts with `export const meta` (ESM syntax) and uses top-level
// `await` and `return`, so require() and import() cannot load it. The loader strips the
// `export` and runs the body in an async function, the shape the runtime uses. The script
// assigns module.exports before its orchestration, so a run gives the pure helpers too.

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const REPO_ROOT = path.resolve(__dirname, '../..');

let pass = 0;
let fail = 0;

function ok(label) {
  console.log(`PASS: ${label}`);
  pass += 1;
}

function bad(label, detail) {
  console.log(`FAIL: ${label}${detail ? ' — ' + detail : ''}`);
  fail += 1;
}

function eq(label, expected, actual) {
  const e = JSON.stringify(expected);
  const a = JSON.stringify(actual);
  if (e === a) ok(label);
  else bad(label, `expected ${e}, got ${a}`);
}

function truthy(label, value, detail) {
  if (value) ok(label);
  else bad(label, detail);
}

async function runSuite(main) {
  try {
    await main();
  } catch (err) {
    bad('unexpected error', err && err.stack ? err.stack : String(err));
  }
  console.log(`\nResults: ${pass} passed, ${fail} failed`);
  process.exit(fail > 0 ? 1 : 0);
}

async function execute(script, globals) {
  const src = fs.readFileSync(script, 'utf8').replace(/^export const meta/m, 'const meta');
  const moduleObj = { exports: {} };
  const names = Object.keys(globals);
  const fn = vm.runInThisContext(`(async function(${['module', 'exports', ...names].join(', ')}) {\n${src}\n})`, { filename: script });
  const ret = await fn(moduleObj, moduleObj.exports, ...names.map((n) => globals[n]));
  return { exports: moduleObj.exports, ret };
}

const copy = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
const nullOnThrow = async (work) => { try { return await work(); } catch { return null; } };

// The hooks of the real runtime. parallel() and pipeline() turn a throw into null, for that
// item alone, and every hook returns copies, never the objects an agent or a thunk returned.
function fakeRuntime({ args, agent, answers = {} }) {
  const calls = [];
  const logs = [];
  const globals = {
    args,
    log: (message) => { logs.push(message); },
    phase: () => {},
    parallel: async (thunks) => copy(await Promise.all(thunks.map((thunk) => nullOnThrow(thunk)))),
    pipeline: async (items, ...stages) => copy(await Promise.all(items.map((item, i) => nullOnThrow(async () => {
      let value = item;
      for (const stage of stages) value = await stage(value, item, i);
      return value;
    })))),
    agent: async (prompt, opts = {}) => {
      calls.push({ label: opts.label, prompt, opts });
      const key = [opts.label, String(opts.label).split(':')[0]].find((k) => Object.hasOwn(answers, k));
      if (key === undefined && !agent) throw new Error(`the test gives no answer for agent ${opts.label}`);
      const given = key === undefined ? agent : answers[key];
      const answer = await (typeof given === 'function' ? given(prompt, opts) : given);
      if (answer instanceof Error) throw answer;
      return copy(answer);
    },
  };
  return { globals, calls, logs };
}

// The workflow script at `relativePath` in this repository.
function workflow(relativePath) {
  const script = path.join(REPO_ROOT, relativePath);

  // Runs the script against the fake runtime. `answers` maps an agent label, or the part of
  // it before the colon, to what that agent returns; `agent(prompt, opts)` answers the labels
  // `answers` does not name. An answer of null is a dead agent, an Error is an agent that
  // throws, and a function is called for the answer. `hooks` replaces hooks of the runtime.
  async function run({ hooks = {}, ...runtimeOptions }) {
    const { globals, calls, logs } = fakeRuntime(runtimeOptions);
    const result = await execute(script, { ...globals, ...hooks });
    return { ...result, calls, logs };
  }

  // A run whose args must be refused before any phase or agent starts.
  function runWithBadArgs(args = '{}') {
    const throwIfCalled = (name) => () => { throw new Error(`${name} must not be called on the bad-args path`); };
    return run({ args, agent: throwIfCalled('agent'), hooks: Object.fromEntries(['phase', 'parallel', 'pipeline'].map((name) => [name, throwIfCalled(name)])) });
  }

  // Without the throw the harness would record a run with no `agent` hook as completed.
  async function assertMissingAgentHookThrows() {
    let message = '';
    try {
      await execute(script, {});
    } catch (err) {
      message = String(err && err.message);
    }
    truthy('broken-runtime: missing agent hook fails loudly', /did not inject the .agent. hook/.test(message), `got ${message || 'no throw'}`);
  }

  return { run, runWithBadArgs, assertMissingAgentHookThrows };
}

module.exports = { REPO_ROOT, ok, bad, eq, truthy, runSuite, workflow };
