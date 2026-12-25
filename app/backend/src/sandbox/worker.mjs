// worker.mjs — child process that runs one piece of generated code in QuickJS, a
// JavaScript engine compiled to WebAssembly. In there the code finds the
// language and the Strudel engine and nothing else: no files, no network, no
// environment variables, no processes.
//
// stdin:  JSON {engine, code, cycles}
// stdout: one JSON line {ok: true, events} | {ok: false, error}
import { text } from 'node:stream/consumers';
import variant from '@jitl/quickjs-wasmfile-release-sync';
import { newQuickJSWASMModuleFromVariant } from 'quickjs-emscripten-core';

const MEMORY_LIMIT_BYTES = 128 * 1024 * 1024;
const STACK_LIMIT_BYTES = 1024 * 1024;

const { engine, code, cycles } = JSON.parse(await text(process.stdin));

const quickjs = await newQuickJSWASMModuleFromVariant(variant);
const runtime = quickjs.newRuntime();
runtime.setMemoryLimit(MEMORY_LIMIT_BYTES);
runtime.setMaxStackSize(STACK_LIMIT_BYTES);
const vm = runtime.newContext();

/** The answer comes from inside the sandbox: take over two plain values, no more. */
function checked(answer) {
  if (answer?.ok === true && Number.isSafeInteger(answer.events) && answer.events >= 0) {
    return { ok: true, events: answer.events };
  }
  return { ok: false, error: String(answer?.error ?? 'the code gave no usable result').slice(0, 500) };
}

let result;
try {
  vm.unwrapResult(vm.evalCode(engine, 'engine.js'));
  const evaluate = vm.getProp(vm.global, 'evaluate');
  const promise = vm.unwrapResult(
    vm.callFunction(evaluate, vm.undefined, vm.newString(code), vm.newNumber(cycles)),
  );
  vm.unwrapResult(runtime.executePendingJobs()); // until nothing is left to do
  const state = vm.getPromiseState(promise);
  if (state.type === 'pending') throw new Error('the code waits for something that never happens');
  result = checked(JSON.parse(vm.getString(vm.unwrapResult(state))));
} catch (e) {
  result = checked({ ok: false, error: e?.message });
}
console.log(JSON.stringify(result));
process.exit(0);
