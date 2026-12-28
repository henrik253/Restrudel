// details.ts — how a code came about, in words: for whoever opens "Details".
// Pure, so Node can test it (test/details.test.ts).
import type { CodegenMode, JobResultMsg } from '../protocol.ts';

export interface Details {
  /** Name and text, one line each. */
  facts: [name: string, text: string][];
  /** The notes on a grid, as the language model reads them. */
  grid: string | null;
  /** The code as it was before the AI. Null: no AI was there, or it wrote the code by itself. */
  before: string | null;
  /** Why this is the code without the AI's clean-up, in a sentence. Null: it was cleaned up, or it was not meant to be. */
  leftOut: string | null;
  /** What the change in words has done to the notes, in a sentence. Null: there was none, or nobody knows. */
  notes: string | null;
  /** How the notes have become code. */
  way: CodegenMode;
}

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
const percent = (x: number) => `${Math.round(100 * x)} %`;

/** Who has listened, and who has decided that. */
function listener({ transcriber }: JobResultMsg): string | null {
  if (!transcriber) return null;
  const { modelVersion, modelChoice, classifier } = transcriber;
  const name = (which: string) =>
    `the ${which === 'base' ? 'base' : 'fine-tuned'} model${modelVersion ? ` (${modelVersion})` : ''}`;
  if (modelChoice === 'base' || modelChoice === 'finetuned') return `${name(modelChoice)}, as you chose`;
  if (classifier?.error) return `${name('finetuned')}, because the genre test did not work`;
  if (!classifier) return modelVersion ? `the model ${modelVersion}` : null;
  const { route, predictedClass, probs } = classifier;
  const sure = predictedClass ? probs?.[predictedClass] : undefined;
  const heard = predictedClass
    ? `, which heard ${predictedClass.replace(/_/g, ' ')}${sure === undefined ? '' : ` (${percent(sure)})`}`
    : '';
  return `${name(route)}, picked by the genre test${heard}`;
}

/** The name of the language model; how it was asked only when that is not the usual way. */
const nameOf = ({ model, source }: NonNullable<JobResultMsg['llm']>) =>
  source === 'sdk' ? model : `${model}, ${source}`;

/** Who has written the code from the notes. */
function writer({ codegen, llm, change, attempts, code, rawCode, meta }: JobResultMsg): string {
  // An answer that was kept may be older than our own program.
  const tool = meta?.codegen === 'm2s' ? 'MIDI-To-Strudel, a tool without AI' : 'our own program, without AI';
  if (codegen === 'm2s') return tool;
  // After a change in words these are the model and the attempts of the change.
  if (change) return codegen === 'llm' ? 'the AI, from the notes' : `${tool}, then the AI cleaned it up`;
  const model = llm ? `the AI (${nameOf(llm)})` : 'the AI';
  if (codegen === 'llm') return `${model}, from the notes${attempts && attempts > 1 ? `, at attempt ${attempts}` : ''}`;
  return `${tool}, then ${model} ${code === rawCode ? 'looked at it and changed nothing' : 'cleaned it up'}`;
}

export function detailsOf(result: JobResultMsg): Details {
  const { events, timings, meta, change, llm, describeText, rawCode } = result;
  const steps = (
    [
      ['to cut', timings.cutMs],
      ['to listen', timings.transcribeMs],
      ['to write', change ? undefined : timings.generateMs],
    ] as const
  ).flatMap(([what, ms]) => (ms === undefined ? [] : [`${seconds(ms)} ${what}`]));
  const heard = listener(result);
  const notes = change?.notes ?? null;
  const voices = meta?.voiceCount ? `, in ${meta.voiceCount} ${meta.voiceCount === 1 ? 'voice' : 'voices'}` : '';
  return {
    facts: [
      ['Notes', `${events.length}${voices}`],
      ...(steps.length ? ([['Time', steps.join(', ')]] as [string, string][]) : []),
      ...(heard ? ([['Heard by', heard]] as [string, string][]) : []),
      ['Written by', writer(result)],
      ...(change
        ? ([
            [
              'Last change',
              `${llm ? `the AI (${nameOf(llm)}), ` : ''}${seconds(timings.generateMs ?? 0)}${notes ? `. ${notes}` : ''}`,
            ],
          ] as [string, string][])
        : []),
    ],
    grid: describeText ?? null,
    before: result.codegen === 'm2s+polish' ? (rawCode ?? null) : null,
    leftOut: meta?.polishSkipped ?? null,
    notes,
    way: meta?.requestedMode ?? result.codegen,
  };
}
