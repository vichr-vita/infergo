// Replays the actions of a Bombadil trace with Playwright against a fresh
// editor, to turn a violation into a reproduction and cut it down:
//
//   node tests/bombadil/replay.cjs <trace.bin> --to 185 --eval "<expression>"
//   node tests/bombadil/replay.cjs <trace.bin> --from 175 --to 185 --drop 179,180 --screenshot shot.png
//
// --to N           the last state whose action is replayed (default: all)
// --from N         skip the actions before state N (the editor starts fresh either way)
// --drop a,b,c     leave out the actions of these states
// --arranged-as N  start from the saved positions and the view the round had at state N,
//                  a state right after a settle (the ruleset itself still starts fresh)
// --eval EXPR      evaluate EXPR in the page afterwards and print its JSON
// --screenshot F   save a screenshot afterwards
// --headed         show the browser
// --print          list the replayed actions as Playwright calls, as a start for a test
//
// Bombadil's own --reproduce replays against a page whose timers and layout it
// does not control and gives up at the first divergence. This does the same
// best-effort replay but never gives up, and its actions can be dropped one by
// one until only the ones that matter are left. Timing differs from the round,
// so a replay that does not show the fault proves nothing.
const { spawnSync } = require('node:child_process');
const { join, resolve } = require('node:path');
const { chromium } = require('@playwright/test');
const { buildBinary } = require('../ui/editor-binary.cjs');
const { startEditor } = require('../ui/editor-fixture.cjs');

const args = process.argv.slice(2);
const flag = name => {
  const at = args.indexOf(name);
  if (at >= 0) args.splice(at, 1);
  return at >= 0;
};
const option = (name, fallback) => {
  const at = args.indexOf(name);
  return at < 0 ? fallback : args.splice(at, 2)[1];
};
const from = Number(option('--from', 0));
const to = Number(option('--to', Infinity));
const drop = new Set(option('--drop', '').split(',').filter(Boolean).map(Number));
const arrangedAs = option('--arranged-as');
const expression = option('--eval');
const screenshot = option('--screenshot');
const headed = flag('--headed');
const print = flag('--print');
const [trace] = args;
if (!trace) {
  console.error('usage: node tests/bombadil/replay.cjs <trace.bin> [--from N] [--to N] [--drop a,b] [--eval EXPR] [--screenshot FILE] [--headed] [--print]');
  process.exit(2);
}

// The keys the spec presses, by key code, as Playwright names them.
const keys = { 8: 'Backspace', 9: 'Tab', 13: 'Enter', 27: 'Escape', 32: 'Space', 37: 'ArrowLeft', 38: 'ArrowUp', 39: 'ArrowRight', 40: 'ArrowDown', 46: 'Delete', 48: '0', 113: 'F2', 187: '=', 189: '-', 191: '/' };
const keyName = code => keys[code] ?? (code >= 65 && code <= 90 ? String.fromCharCode(code + 32) : undefined);

/** One action as the Playwright calls that perform it: [source line, function]. */
function steps(action) {
  if (action === 'Reload') return [['await page.reload();', page => page.reload()]];
  if (action === 'Wait') return [['await page.waitForTimeout(100);', page => page.waitForTimeout(100)]];
  if (typeof action !== 'object' || action === null) return [];
  const [kind, detail] = Object.entries(action)[0];
  const point = ({ x, y }) => `${Math.round(x * 10) / 10}, ${Math.round(y * 10) / 10}`;
  switch (kind) {
    case 'Click': return [[`await page.mouse.click(${point(detail.point)});`, page => page.mouse.click(detail.point.x, detail.point.y)]];
    case 'DoubleClick': return [[`await page.mouse.dblclick(${point(detail.point)});`, page => page.mouse.dblclick(detail.point.x, detail.point.y)]];
    case 'MouseDrag': return [[`await drag(page, { x: ${detail.from.x}, y: ${detail.from.y} }, { x: ${detail.to.x}, y: ${detail.to.y} }, { steps: ${detail.steps} });`, async page => {
      await page.mouse.move(detail.from.x, detail.from.y);
      await page.mouse.down();
      for (let step = 1; step <= detail.steps; step++) {
        await page.mouse.move(detail.from.x + (detail.to.x - detail.from.x) * step / detail.steps, detail.from.y + (detail.to.y - detail.from.y) * step / detail.steps);
        await page.waitForTimeout(detail.delay_millis ?? 0);
      }
      await page.mouse.up();
    }]];
    case 'TypeText': return [[`await page.keyboard.insertText(${JSON.stringify(detail.text)});`, page => page.keyboard.insertText(detail.text)]];
    case 'PressKey': {
      const key = keyName(detail.code);
      if (!key) throw new Error(`no key name for code ${detail.code}`);
      return [[`await page.keyboard.press(${JSON.stringify(key)});`, page => page.keyboard.press(key)]];
    }
    case 'ScrollUp': case 'ScrollDown': {
      const delta = kind === 'ScrollUp' ? -detail.distance : detail.distance;
      return [[`await page.mouse.move(${point(detail.origin)}); await page.mouse.wheel(0, ${delta});`, async page => {
        await page.mouse.move(detail.origin.x, detail.origin.y);
        await page.mouse.wheel(0, delta);
      }]];
    }
    case 'Custom': {
      const [first, second] = detail.arguments ?? [];
      // The spec's own actions: settle and watch only wait, and chord sends one key with modifiers.
      if (detail.name === 'settle') return [['await settled(page); await page.waitForTimeout(700);', async page => {
        await page.waitForFunction(() => document.querySelector('#evaluator')?.getAttribute('data-state') !== 'checking');
        await page.waitForTimeout(700);
      }]];
      if (detail.name === 'watch') return [['await page.waitForTimeout(3000);', page => page.waitForTimeout(3000)]];
      if (detail.name === 'chord') {
        const init = { key: first, bubbles: true, cancelable: true, ctrlKey: second.includes('ctrl'), shiftKey: second.includes('shift'), altKey: second.includes('alt') };
        return [[`await page.evaluate(init => (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', init)), ${JSON.stringify(init)});`,
          page => page.evaluate(init => (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', init)), init)]];
      }
      throw new Error(`no replay for the custom action ${detail.name}`);
    }
    default: throw new Error(`no replay for ${kind}`);
  }
}

async function main() {
  const bombadil = join(resolve(__dirname, '../..'), 'node_modules/.bin/bombadil');
  const dump = spawnSync(bombadil, ['trace', trace, '--json'], { encoding: 'utf8', maxBuffer: 2 ** 31 - 1 });
  if (dump.status !== 0) throw new Error(dump.stderr || dump.error?.message);
  const replayed = [];
  let arrangement;
  for (const line of dump.stdout.split('\n')) {
    if (!line) continue;
    const { index, metadata } = JSON.parse(line);
    if (metadata && String(index) === arrangedAs) {
      const value = name => metadata.snapshots.find(snapshot => snapshot.name === name)?.value;
      arrangement = { nodes: value('audit')?.layout, view: value('view') };
      if (!arrangement.nodes || !arrangement.view) throw new Error(`state ${index} has no audit and view to start from`);
    }
    if (!metadata || index < from || index > to || drop.has(index)) continue;
    // What the spec's `graph` and `view` extractors saw after the action, to notice where the replay parts from the round.
    const seen = name => metadata.snapshots.find(snapshot => snapshot.name === name)?.value;
    const expected = { nodes: seen('graph')?.nodes.length, wires: seen('graph')?.wires.length, k: seen('view')?.k };
    for (const step of steps(metadata.action)) replayed.push([index, ...step, expected]);
  }
  if (print) {
    for (const [index, source] of replayed) console.log(`  ${source} // state ${index}`);
    return;
  }

  buildBinary();
  const editor = await startEditor();
  const browser = await chromium.launch({ headless: !headed });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.on('pageerror', error => console.log(`page error: ${error.message}`));
    await page.goto(editor.url);
    const booted = () => page.waitForFunction(() => document.querySelector('#app') && !document.querySelector('#app').hidden && window.infergoCanvas);
    await booted();
    if (arrangement) {
      // Saves the round's positions as the layout file and its view as the remembered one, then loads the page from them.
      await page.evaluate(async ({ nodes, view }) => {
        const token = new URL(location.href).searchParams.get('token');
        const saved = await fetch(`/api/layout?token=${token}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ version: 1, nodes }) });
        if (!saved.ok) throw new Error(`the layout was not saved: ${saved.status}`);
        await new Promise(resolve => setTimeout(resolve, 500)); // the page remembers its own view 300 ms after it stops moving
        const key = Object.keys(localStorage).find(name => name.startsWith('infergo.view:'));
        localStorage.setItem(key, JSON.stringify({ x: view.x, y: view.y, k: view.k }));
      }, arrangement);
      await page.reload();
      await booted();
    }
    let diverged = false;
    for (const [index, source, perform, expected] of replayed) {
      await perform(page).catch(error => { throw new Error(`state ${index}: ${error.message}`); });
      // Bombadil looks at the page between two actions, which takes about this long.
      await page.waitForTimeout(120);
      // Compared only after a settle, when neither page is in the middle of a glide or a boot.
      if (diverged || expected.k === undefined || !source.startsWith('await settled')) continue;
      const now = await page.evaluate(() => ({
        nodes: document.querySelectorAll('.graph-nodes [data-node]').length,
        wires: document.querySelectorAll('.graph-wires [data-edge]').length,
        k: Math.round((window.infergoCanvas?.transform().k ?? 0) * 10000) / 10000,
      }));
      if (now.nodes !== expected.nodes || now.wires !== expected.wires || now.k !== expected.k) {
        diverged = true;
        console.log(`the replay parts from the round at state ${index} (${source}): the round had ${JSON.stringify(expected)}, the replay has ${JSON.stringify(now)}`);
      }
    }
    if (expression) console.log(JSON.stringify(await page.evaluate(expression), null, 1));
    if (screenshot) await page.screenshot({ path: screenshot });
  } finally {
    await browser.close();
    await editor.stop();
  }
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
