// Prints a Bombadil trace one line per state, for triage:
//
//   node tests/bombadil/trace.cjs .bombadil/<run>/round-1.bin
//   node tests/bombadil/trace.cjs <trace> --from 160 --to 170 --show audit,drift
//
// Each line has the state's index, the seconds since the round began, the
// action that led to it, and the properties it violated. --show adds the
// values of the named extractors (the names of the `extract` constants in the spec).
const { spawnSync } = require('node:child_process');
const { join, resolve } = require('node:path');

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const at = args.indexOf(name);
  return at < 0 ? fallback : args.splice(at, 2)[1];
};
const from = Number(option('--from', 0));
const to = Number(option('--to', Infinity));
const show = option('--show', '').split(',').filter(Boolean);
const [trace] = args;
if (!trace) {
  console.error('usage: node tests/bombadil/trace.cjs <trace.bin> [--from N] [--to N] [--show extractor,...]');
  process.exit(2);
}

const bombadil = join(resolve(__dirname, '../..'), 'node_modules/.bin/bombadil');
const dump = spawnSync(bombadil, ['trace', trace, '--json'], { encoding: 'utf8', maxBuffer: 2 ** 31 - 1 });
if (dump.status !== 0) {
  console.error(dump.stderr || dump.error?.message);
  process.exit(1);
}

/** A short name for an action: its kind, and what tells two of that kind apart. */
function label(action) {
  if (action === null || action === undefined) return 'start';
  if (typeof action === 'string') return action;
  const [kind, detail] = Object.entries(action)[0];
  const at = point => `${Math.round(point.x)},${Math.round(point.y)}`;
  switch (kind) {
    case 'Custom': return `${detail.name}(${(detail.arguments ?? []).join(', ')})`;
    case 'Click': case 'DoubleClick': {
      const { accessible_name: name, text_content: text, id, tag } = detail.fingerprint;
      return `${kind} ${name ?? text ?? id ?? tag} @${at(detail.point)}`;
    }
    case 'MouseDrag': return `MouseDrag ${at(detail.from)} -> ${at(detail.to)}`;
    case 'TypeText': return `TypeText ${JSON.stringify(detail.text)}`;
    case 'PressKey': return `PressKey ${detail.code}`;
    default: return kind;
  }
}

let start;
for (const line of dump.stdout.split('\n')) {
  if (!line) continue;
  const { index, metadata } = JSON.parse(line);
  if (!metadata) continue; // the last line says why the round ended
  start ??= metadata.timestamp;
  if (index < from || index > to) continue;
  const violated = metadata.violations.map(violation => violation.name ?? JSON.stringify(violation));
  const seconds = ((metadata.timestamp - start) / 1e6).toFixed(1).padStart(6);
  console.log(`${String(index).padStart(5)} ${seconds}s  ${label(metadata.action)}${violated.length ? `  VIOLATED ${violated.join(', ')}` : ''}`);
  for (const name of show) {
    for (const snapshot of metadata.snapshots.filter(snapshot => snapshot.name === name)) {
      console.log(`        ${name} = ${JSON.stringify(snapshot.value)}`);
    }
  }
}
