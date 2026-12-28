// worker.mjs — child process that runs one piece of generated code in QuickJS, a
// JavaScript engine compiled to WebAssembly. In there the code finds the
// language and the Strudel engine and nothing else: no files, no network, no
// environment variables, no processes.
//
// stdin:  JSON {engine, code, cycles}
// stdout: one JSON line, what answer.mjs makes of the answer of guest.mjs
import { text } from 'node:stream/consumers';
import variant from '@jitl/quickjs-wasmfile-release-sync';
import { newQuickJSWASMModuleFromVariant } from 'quickjs-emscripten-core';
import { MOST, rebuilt } from './answer.mjs';

const MEMORY_LIMIT_BYTES = 128 * 1024 * 1024;
const STACK_LIMIT_BYTES = 1024 * 1024;

const { engine, code, cycles } = JSON.parse(await text(process.stdin));

const quickjs = await newQuickJSWASMModuleFromVariant(variant);
const runtime = quickjs.newRuntime();
runtime.setMemoryLimit(MEMORY_LIMIT_BYTES);
runtime.setMaxStackSize(STACK_LIMIT_BYTES);
const vm = runtime.newContext();

/** The text that evaluate() has answered. A text of 100 MB is not even fetched. */
function answerOf(state) {
  const text = vm.unwrapResult(state);
  if (vm.typeof(text) !== 'string' || vm.getNumber(vm.getProp(text, 'length')) > MOST.answer) return null;
  return JSON.parse(vm.getString(text));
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
  result = rebuilt(answerOf(state));
} catch (e) {
  result = rebuilt({ ok: false, error: e?.message });
}
process.stdout.write(`${JSON.stringify(result)}\n`, () => process.exit(0));
