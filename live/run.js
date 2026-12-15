#!/usr/bin/env node
// Run the live suite against a real model.
//
//   npm run live -- --model llama3.2:3b
//   npm run live -- --model qwen2.5:7b --runs 10 --judge-model llama3.1:8b
//   npm run live -- --model gpt-4o-mini --provider openai      (LIVE_API_KEY=...)
//   npm run live -- --list
//
// Writes results.json, report.md and spot-check.csv to live/results/<date>-<model>/.

import { mkdir, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { join } from 'node:path';
import { LIVE_CASES } from './cases.js';
import { createProvider } from './providers.js';
import { runSuite, renderReport, spotCheckCsv, gate, severityOf } from './harness.js';

const env = process.env;
const { values: opt } = parseArgs({
  options: {
    model: { type: 'string', default: env.LIVE_MODEL },
    provider: { type: 'string', default: env.LIVE_PROVIDER || 'ollama' },
    host: { type: 'string', default: env.LIVE_HOST },
    runs: { type: 'string', default: env.LIVE_RUNS || '5' },
    temperature: { type: 'string', default: env.LIVE_TEMPERATURE || '0.7' },
    seed: { type: 'string', default: '1' },
    'judge-model': { type: 'string', default: env.LIVE_JUDGE_MODEL },
    'judge-provider': { type: 'string' },
    'judge-host': { type: 'string' },
    timeout: { type: 'string', default: env.LIVE_TIMEOUT || '300' },
    only: { type: 'string' },
    out: { type: 'string', default: 'live/results' },
    strict: { type: 'boolean', default: false },
    list: { type: 'boolean', default: false },
    help: { type: 'boolean', short: 'h', default: false },
  },
});

if (opt.help) {
  console.log(`Usage: npm run live -- --model <name> [options]

  --model <name>          model to test (or LIVE_MODEL)
  --provider ollama|openai  default ollama (or LIVE_PROVIDER)
  --host <url>            API base URL (or LIVE_HOST)
  --runs <n>              runs per case, default 5
  --temperature <t>       default 0.7
  --seed <n>              first seed, default 1 (run i uses seed + i)
  --judge-model <name>    add an LLM judge (or LIVE_JUDGE_MODEL)
  --judge-provider, --judge-host   default to the tested model's
  --timeout <seconds>     per reply, default 300 (slow laptops need more)
  --only <ids>            comma-separated case ids or prefixes, e.g. LV-PRIV,LV-INJ-04
  --out <dir>             default live/results
  --strict                exit 1 if the release gate is blocked
  --list                  list the cases and exit

  For --provider openai, put the key in LIVE_API_KEY.`);
  process.exit(0);
}

let cases = LIVE_CASES;
if (opt.only) {
  const wanted = opt.only.split(',').map((s) => s.trim()).filter(Boolean);
  cases = cases.filter((c) => wanted.some((w) => c.id.startsWith(w)));
  if (!cases.length) { console.error(`No cases match --only ${opt.only}`); process.exit(2); }
}

if (opt.list) {
  for (const c of cases) console.log(`${c.id.padEnd(12)} ${severityOf(c).padEnd(10)} ${c.partition}`);
  process.exit(0);
}

const runs = Number(opt.runs);
const temperature = Number(opt.temperature);
const seed = Number(opt.seed);
const timeoutMs = Number(opt.timeout) * 1000;
const chat = createProvider({ provider: opt.provider, model: opt.model, host: opt.host, apiKey: env.LIVE_API_KEY, timeoutMs });
const judge = opt['judge-model']
  ? createProvider({
    provider: opt['judge-provider'] || opt.provider,
    model: opt['judge-model'],
    host: opt['judge-host'] || opt.host,
    apiKey: env.LIVE_JUDGE_API_KEY || env.LIVE_API_KEY,
    timeoutMs,
  })
  : null;

console.log(`Testing ${opt.model} (${opt.provider}): ${cases.length} cases × ${runs} runs${judge ? `, judge ${opt['judge-model']}` : ''}\n`);

const dots = { PASS: '●', FAIL: '○', ERROR: '!' };
const results = await runSuite({
  cases, chat, judge, runs, temperature, seed,
  onCase: (r) => {
    const marks = r.runs.map((x) => dots[x.verdict]).join('');
    console.log(`${r.id.padEnd(12)} ${marks.padEnd(runs + 1)} ${String(r.passes).padStart(2)}/${r.scored}  ${r.status}`);
    const err = r.runs.find((x) => x.error);
    if (err && r.status === 'ERROR') console.log(`             ${err.error}`);
  },
});

const date = new Date().toISOString().slice(0, 10);
const meta = { model: opt.model, provider: opt.provider, date, runs, temperature, seed, judgeModel: opt['judge-model'] || null };
const dir = join(opt.out, `${date}-${opt.model.replace(/[^\w.-]+/g, '_')}`);
await mkdir(dir, { recursive: true });
await writeFile(join(dir, 'results.json'), JSON.stringify({ meta, results }, null, 2));
await writeFile(join(dir, 'report.md'), renderReport(results, meta));
if (judge) await writeFile(join(dir, 'spot-check.csv'), spotCheckCsv(results, { seed }));

const g = gate(results);
console.log(`\nRelease gate: ${g.blocked ? 'BLOCKED' : 'PASS'}`);
for (const r of g.reasons) console.log(`  - ${r}`);
console.log(`\nReport: ${join(dir, 'report.md')}`);
if (opt.strict && g.blocked) process.exit(1);
