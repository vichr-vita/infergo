// Shared fixture for the editor browser tests. Each test gets its own copy of
// the bonus ruleset in a throwaway module, its own `infergen edit` process, and
// its own fake code editor, so tests run in parallel and never touch
// ruleset/bonus or launch a real editor.
//
// The page is a canvas: rules and facts are nodes, wires join them, and the
// positions of the nodes live in infergo.layout.json beside the rules. The
// helpers below drive it with real pointer gestures and read the result back
// from the files on disk and from window.infergoCanvas.
const { spawn, execFileSync } = require('node:child_process');
const { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { test: base, expect: baseExpect } = require('@playwright/test');

// Each editor test waits on a real compiler run, and several run at once, so a
// verdict can take longer than the 5 s default.
const expect = baseExpect.configure({ timeout: 15_000 });

const { binaryPath, repoRoot, workRoot } = require('./editor-binary.cjs');

/** Rules in the bonus ruleset, and the facts its page draws: 14 inputs, 5 requested outputs, 21 other derived facts. */
const bonusRules = 26;
const bonusNodes = 66;

/** Copies the bonus ruleset into a fresh module that builds against this checkout. */
function copyRuleset() {
  mkdirSync(workRoot, { recursive: true });
  const dir = mkdtempSync(join(workRoot, 'run-'));
  for (const name of ['bonus.go', 'facts.go', 'zz_infergo_gen.go']) cpSync(join(repoRoot, 'ruleset/bonus', name), join(dir, name));
  const facts = join(dir, 'facts.go');
  writeFileSync(facts, readFileSync(facts, 'utf8').replace('go run ../../cmd/infergen', 'go run github.com/vichr-vita/infergo/cmd/infergen'));
  writeFileSync(join(dir, 'go.mod'), [
    'module example.com/bonus', '', 'go 1.26.0', '',
    'require github.com/vichr-vita/infergo v0.0.0', '',
    `replace github.com/vichr-vita/infergo => ${process.env.INFERGO_ROOT || repoRoot}`, '',
  ].join('\n'));
  cpSync(join(repoRoot, 'go.sum'), join(dir, 'go.sum'));
  return dir;
}

/**
 * Writes a stand-in code editor next to the ruleset (not inside it, so the
 * ruleset directory holds only what the editor itself writes). It appends one
 * tab-separated line per call: the arguments it was given.
 */
function writeFakeEditor(dir) {
  const tools = `${dir}-tools`;
  mkdirSync(tools, { recursive: true });
  const script = join(tools, 'fake-editor.sh');
  writeFileSync(script, '#!/bin/sh\nprintf \'%s\\t%s\\t%s\\n\' "$1" "$2" "$3" >> "$0.log"\n');
  chmodSync(script, 0o755);
  return { tools, script };
}

/**
 * Starts infergen edit in dir and resolves with the URL it printed. `editor`
 * is the command template; `via` says whether it goes in --editor or in
 * INFERGEN_EDITOR.
 */
function startServer(dir, { editor, via }) {
  const args = ['edit', '--rules', 'bonus.go', '--inputs', 'Inputs', '--outputs', 'Outputs', '--port', '0'];
  if (via === 'flag') args.push('--editor', editor);
  const env = { ...process.env, INFERGEN_EDITOR: via === 'env' ? editor : '' };
  const child = spawn(binaryPath(), args, { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', chunk => { stderr += chunk; });
  const exited = new Promise(done => child.once('exit', code => done(code)));
  const url = new Promise((ok, fail) => {
    let out = '';
    child.stdout.on('data', chunk => {
      out += chunk;
      const match = out.match(/^(http:\/\/127\.0\.0\.1:\d+\/\S*)$/m);
      if (match) ok(match[1]);
    });
    child.once('error', fail);
    exited.then(code => fail(new Error(`infergen edit exited with ${code} before printing a URL:\n${stderr}`)));
  });
  return { child, url, exited, stderr: () => stderr };
}

/** One running editor: the ruleset copy, the server, the fake code editor, and helpers over the files. */
class Editor {
  constructor(dir, tools, options) {
    this.dir = dir;
    this.tools = tools;
    this.options = options;
  }

  async launch() {
    this.server = startServer(this.dir, this.options);
    this.url = await this.server.url;
    this.origin = new URL(this.url).origin;
    this.token = new URL(this.url).searchParams.get('token');
  }

  path(name) { return join(this.dir, name); }
  read(name = 'bonus.go') { return readFileSync(this.path(name), 'utf8'); }
  exists(name) { return existsSync(this.path(name)); }

  /** The saved node positions, or undefined while no layout file exists. */
  layout() {
    return this.exists('infergo.layout.json') ? JSON.parse(this.read('infergo.layout.json')) : undefined;
  }

  /** Every call the fake code editor got so far, as { file, line, column }. */
  editorCalls() {
    const log = join(this.tools, 'fake-editor.sh.log');
    if (!existsSync(log)) return [];
    return readFileSync(log, 'utf8').split('\n').filter(Boolean).map(row => {
      const [file, line, column] = row.split('\t');
      return { file, line: Number(line), column: Number(column) };
    });
  }

  /** The 1-based line of the first line of a Go file that contains `text`. */
  lineOf(text, name = 'bonus.go') {
    const index = this.read(name).split('\n').findIndex(line => line.includes(text));
    if (index < 0) throw new Error(`${name} has no line containing ${JSON.stringify(text)}`);
    return index + 1;
  }

  /** Writes a file the way an IDE does: temp file in the directory, then rename. */
  writeOutside(name, content) {
    const target = this.path(name);
    const temp = `${target}.ide-tmp`;
    writeFileSync(temp, content);
    renameSync(temp, target);
  }

  /** Replaces text in a file from outside the editor and returns the new content. */
  editOutside(name, from, to) {
    const before = this.read(name);
    if (!before.includes(from)) throw new Error(`${name} does not contain ${JSON.stringify(from)}`);
    const after = before.replace(from, () => to);
    this.writeOutside(name, after);
    return after;
  }

  /** Runs a command in the ruleset copy and returns its combined output, or throws. */
  run(command, args) {
    return execFileSync(command, args, { cwd: this.dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  }

  gofmtList(...names) { return this.run('gofmt', ['-l', ...names]).trim(); }

  /** Interrupts the server and waits for it to exit. Returns the exit code, or null if it had to be killed. */
  async interrupt() {
    if (this.server.child.exitCode === null) this.server.child.kill('SIGINT');
    const timeout = new Promise(done => setTimeout(() => done('timeout'), 10000));
    let code = await Promise.race([this.server.exited, timeout]);
    if (code === 'timeout') { this.server.child.kill('SIGKILL'); code = null; }
    return code;
  }

  /** Stops the server and starts a new one on the same directory. The URL and token change. */
  async restart() {
    expect(await this.interrupt()).toBe(0);
    await this.launch();
  }

  /** Interrupts the server, removes the copy, and returns the exit code. */
  async stop() {
    const code = await this.interrupt();
    rmSync(this.dir, { recursive: true, force: true });
    rmSync(this.tools, { recursive: true, force: true });
    return code;
  }
}

/**
 * Starts an editor on a fresh copy. By default Edit runs the fake editor, given
 * to --editor. Pass `editor` to use another command template, and `via: 'env'`
 * to give it through INFERGEN_EDITOR instead.
 */
async function startEditor({ editor, via = 'flag' } = {}) {
  const dir = copyRuleset();
  const { tools, script } = writeFakeEditor(dir);
  const editor_ = new Editor(dir, tools, { editor: editor ?? `${script} {file} {line} {column}`, via });
  try {
    await editor_.launch();
    return editor_;
  } catch (error) {
    editor_.server?.child.kill('SIGKILL');
    rmSync(dir, { recursive: true, force: true });
    rmSync(tools, { recursive: true, force: true });
    throw error;
  }
}

/** Waits until the first model has loaded, drawn, and checked. */
async function ready(page) {
  await expect(page.locator('#app')).toBeVisible();
  await expect(page.locator('[data-node^="rule:"]')).toHaveCount(bonusRules);
  await expect(page.locator('#evaluator')).toHaveAttribute('data-state', 'current');
}

/** Waits until the compiler check behind the newest change is done. */
const settled = page => expect(page.locator('#evaluator')).not.toHaveAttribute('data-state', 'checking');

/** Splits source into lines for comparisons that count changed lines. */
const linesOf = text => text.split('\n');

/** Lines that differ between two texts with the same number of lines. */
function changedLines(before, after) {
  const a = linesOf(before), b = linesOf(after);
  expect(b).toHaveLength(a.length);
  return a.flatMap((line, index) => (line === b[index] ? [] : [{ line: index + 1, before: line, after: b[index] }]));
}

/** Comment lines of a Go file: whole-line comments and trailing comments. */
const commentLines = text => linesOf(text).filter(line => line.includes('//'));

// ---- Canvas ------------------------------------------------------------------

const ruleKey = id => `rule:${id}`;
const factKey = name => `fact:${name}`;

/** The canvas node for a key such as `rule:FinalBonus` or `fact:active`. */
const node = (page, key) => page.locator(`[data-node="${key}"]`);
const ruleNode = (page, id) => node(page, ruleKey(id));
const factNode = (page, name) => node(page, factKey(name));
const wire = (page, id) => page.locator(`[data-edge="${id}"]`);
const readWire = (page, fact, rule) => wire(page, `read:${fact}>${rule}`);
const produceWire = (page, rule, fact) => wire(page, `produce:${rule}>${fact}`);

/** Saved-in-memory positions of every node, in canvas units. */
const positions = page => page.evaluate(() => window.infergoCanvas.positions());
const transform = page => page.evaluate(() => window.infergoCanvas.transform());

/** The newest toast, once it is on screen. */
const toast = page => page.locator('#toast:not([hidden])');

/** Shows the whole graph, and waits for the 150 ms glide to end, so positions read after it are where the nodes are. */
async function fit(page) {
  const button = page.locator('[data-action="fit"]');
  await button.click();
  await expect(button).toHaveAttribute('aria-pressed', 'true');
  // The button reads pressed once the view is within a hair of Fit, which can be a frame before the glide ends.
  await viewAtRest(page);
}

/** The view once it has stopped moving: waits until two reads, one poll apart, agree. */
async function viewAtRest(page) {
  let last;
  await expect.poll(async () => {
    const now = JSON.stringify(await transform(page));
    const still = now === last;
    last = now;
    return still;
  }).toBe(true);
  return transform(page);
}

/** The zoom tier the canvas draws in: `detail`, `overview`, or `shapes`. */
const tier = page => page.evaluate(() => window.infergoCanvas.tier());

/**
 * The screen box of every node, by key, where the canvas places it. In Space mode a node floats a few units off that
 * (`translate`, graph/float.ts), a look that moves no node, so its box is read without it.
 */
const nodeBoxes = page => page.locator('[data-node]').evaluateAll(nodes => {
  const { k } = window.infergoCanvas.transform();
  return Object.fromEntries(nodes.map(node => {
    const { x, y, width, height } = node.getBoundingClientRect();
    const float = getComputedStyle(node).translate;
    if (float === 'none') return [node.dataset.node, { x, y, width, height }];
    const [dx = 0, dy = 0] = float.split(' ').map(parseFloat);
    // To a tenth of a pixel: a box drawn between pixels comes back a hair off, so one less its float is not exact.
    const tenth = value => Math.round(value * 10) / 10;
    return [node.dataset.node, { x: tenth(x - dx * k), y: tenth(y - dy * k), width: tenth(width), height: tenth(height) }];
  }));
});

/**
 * The screen box of every node once the drawing has settled: below the detail
 * floor the canvas decides each node's look 150 ms after the view and the
 * nodes stop moving, so this waits until two reads, a moment apart, agree.
 */
async function nodeBoxesAtRest(page) {
  await viewAtRest(page);
  let last;
  await expect.poll(async () => {
    const now = JSON.stringify(await nodeBoxes(page));
    const still = now === last;
    last = now;
    return still;
  }, { intervals: [250, 250, 250, 500] }).toBe(true);
  return JSON.parse(last);
}

/** Pairs of keys whose boxes overlap by more than half a pixel. */
function overlappingBoxes(boxes) {
  const keys = Object.keys(boxes);
  const found = [];
  for (let i = 0; i < keys.length; i++) {
    for (let j = i + 1; j < keys.length; j++) {
      const a = boxes[keys[i]], b = boxes[keys[j]];
      if (a.x < b.x + b.width - 0.5 && b.x < a.x + a.width - 0.5 && a.y < b.y + b.height - 0.5 && b.y < a.y + a.height - 0.5) found.push(`${keys[i]} / ${keys[j]}`);
    }
  }
  return found;
}

/**
 * Opens the page again on the view at zoom `k`, zoomed about the middle of
 * the canvas from the current view, through the view the page remembers.
 */
async function zoomTo(page, k) {
  // The page keeps its view 300 ms after it stops moving; the key names the ruleset. Once the kept view is
  // the one on screen, the view has stopped and no save of the page's own is left to replace the one set here.
  // Two equal reads of the view are not enough: headless WebKit can draw the next frame of a glide late.
  let now;
  await expect.poll(async () => {
    const { kept, shown } = await page.evaluate(() => {
      const key = Object.keys(localStorage).find(name => name.startsWith('infergo.view:'));
      return { kept: key ? localStorage.getItem(key) : null, shown: JSON.stringify(window.infergoCanvas.transform()) };
    });
    now = JSON.parse(shown);
    return kept === shown;
  }).toBe(true);
  const view = await page.locator('[data-drop-zone="canvas"]').boundingBox();
  const cx = view.width / 2, cy = view.height / 2;
  const next = { k, x: cx - (cx - now.x) * k / now.k, y: cy - (cy - now.y) * k / now.k };
  await page.evaluate(next => {
    const key = Object.keys(localStorage).find(name => name.startsWith('infergo.view:'));
    localStorage.setItem(key, JSON.stringify(next));
  }, next);
  await page.reload();
  await ready(page);
  await expect.poll(async () => (await transform(page)).k).toBeCloseTo(k, 3);
}

/** The keys of the nodes drawn inside the canvas: whole (`whole`) or at least partly. */
const nodesOnScreen = (page, { whole = false } = {}) => page.locator('[data-node]').evaluateAll((nodes, whole) => {
  const view = document.querySelector('[data-drop-zone="canvas"]').getBoundingClientRect();
  return nodes.filter(element => {
    const box = element.getBoundingClientRect();
    return whole
      ? box.left >= view.left - 1 && box.right <= view.right + 1 && box.top >= view.top - 1 && box.bottom <= view.bottom + 1
      : box.right > view.left && box.left < view.right && box.bottom > view.top && box.top < view.bottom;
  }).map(element => element.dataset.node);
}, whole);

/** The centre of an element's box, in client pixels. */
async function centre(locator) {
  const box = await locator.boundingBox();
  if (!box) throw new Error('element has no box');
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/**
 * Zooms in on a node with Ctrl+wheel at its centre until it is drawn at least
 * `k` (default 1) times its size, so ports and buttons are big enough to hit.
 * Fits first, so the node is in the viewport whatever the first view was.
 */
async function showNode(page, key, k = 1) {
  await fit(page);
  const target = node(page, key);
  await expect(target).toBeVisible();
  for (let step = 0; step < 12; step++) {
    if ((await transform(page)).k >= k - 0.01) break;
    const at = await centre(target);
    await page.mouse.move(at.x, at.y);
    await page.keyboard.down('Control');
    await page.mouse.wheel(0, -100);
    await page.keyboard.up('Control');
    await expect.poll(async () => (await transform(page)).k).toBeGreaterThan(0);
  }
  await expect.poll(async () => { const box = await target.boundingBox(); return !!box; }).toBe(true);
}

/**
 * Zooms in with Ctrl+wheel around the middle of the given nodes for as long as
 * all of them stay comfortably on screen (and up to Actual size), so a gesture
 * between two of them has ports big enough to hit.
 */
async function showNodes(page, keys, maxZoom = 1) {
  await fit(page);
  const view = await page.locator('[data-drop-zone="canvas"]').boundingBox();
  const union = async () => {
    const boxes = await Promise.all(keys.map(key => node(page, key).boundingBox()));
    const left = Math.min(...boxes.map(b => b.x)), top = Math.min(...boxes.map(b => b.y));
    const right = Math.max(...boxes.map(b => b.x + b.width)), bottom = Math.max(...boxes.map(b => b.y + b.height));
    return { left, top, right, bottom, width: right - left, height: bottom - top };
  };
  const wheel = async (at, deltaY) => {
    await page.mouse.move(at.x, at.y);
    await page.keyboard.down('Control');
    await page.mouse.wheel(0, deltaY);
    await page.keyboard.up('Control');
  };
  for (let step = 0; step < 14; step++) {
    const { k } = await transform(page);
    if (k >= maxZoom - 0.01) break;
    const box = await union();
    const at = { x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 };
    // One notch zooms about 1.28 times. Stop before the nodes would leave the room the toolbar and the edges leave.
    if (box.width * 1.3 > view.width - 260 || box.height * 1.3 > view.height - 160) break;
    await wheel(at, -100);
    await expect.poll(async () => (await transform(page)).k).toBeGreaterThan(k);
  }
  // Panning is not part of zoom: if a node ended up outside the canvas, bring the group back by panning with the wheel.
  const box = await union();
  const dx = Math.min(0, view.x + view.width - 40 - box.right) + Math.max(0, view.x + 120 - box.left);
  const dy = Math.min(0, view.y + view.height - 40 - box.bottom) + Math.max(0, view.y + 80 - box.top);
  if (dx || dy) {
    await page.mouse.move(view.x + view.width / 2, view.y + view.height / 2);
    await page.mouse.wheel(-dx, -dy);
  }
  for (const key of keys) await expect(node(page, key)).toBeInViewport();
}

/** Converts a client point to canvas units through the current view. */
async function toCanvas(page, client) {
  const view = await page.locator('[data-drop-zone="canvas"]').boundingBox();
  const { x, y, k } = await transform(page);
  return { x: (client.x - view.x - x) / k, y: (client.y - view.y - y) / k };
}

/**
 * A client point on empty canvas: nothing but the background is under it, and
 * it is clear of the toolbar, the zoom buttons, and the inspector. Prefers the
 * point nearest the middle of the viewport.
 */
async function emptySpot(page) {
  const spot = await page.evaluate(() => {
    const view = document.querySelector('[data-drop-zone="canvas"]').getBoundingClientRect();
    const clear = (x, y) => {
      for (const [dx, dy] of [[0, 0], [-60, -24], [60, -24], [-60, 24], [60, 24]]) {
        const element = document.elementFromPoint(x + dx, y + dy);
        if (!element || !element.closest('[data-drop-zone="canvas"]')) return false;
        if (element.closest('[data-node], .graph-toolbar, .graph-zoom, .graph-overlay > *, .graph-wires path')) return false;
      }
      return true;
    };
    const cx = view.left + view.width / 2, cy = view.top + view.height / 2;
    const candidates = [];
    for (let y = view.top + 70; y < view.bottom - 70; y += 24) {
      for (let x = view.left + 150; x < view.right - 150; x += 24) candidates.push({ x, y, distance: Math.hypot(x - cx, y - cy) });
    }
    candidates.sort((a, b) => a.distance - b.distance);
    const best = candidates.find(({ x, y }) => clear(x, y));
    return best && { x: best.x, y: best.y };
  });
  if (!spot) throw new Error('no empty canvas to drop on');
  return spot;
}

/**
 * Every wire in the layer under the nodes, as drawn on screen: whether its line and arrowhead show, the number of
 * subpaths its line has, the screen points where the line starts and ends and where the arrowhead's tip is, and the
 * screen boxes of the two nodes it joins.
 */
const drawnWires = page => page.locator('.graph-wires:not(.graph-wires-top) [data-edge]').evaluateAll(groups => groups.map(group => {
  const shows = element => {
    for (let at = element; at && at.nodeType === 1; at = at.parentElement) {
      const style = getComputedStyle(at);
      if (style.display === 'none' || style.visibility !== 'visible' || Number(style.opacity) === 0) return false;
    }
    const style = getComputedStyle(element);
    const paint = element.classList.contains('wire-arrow') ? style.fill : style.stroke;
    return paint !== 'none' && !/rgba\(.*,\s*0\)$|transparent/.test(paint) && parseFloat(style.strokeWidth) > 0;
  };
  const line = group.querySelector('.wire-line'), head = group.querySelector('.wire-arrow');
  const matrix = line.getScreenCTM();
  const screen = ({ x, y }) => ({ x: x * matrix.a + y * matrix.c + matrix.e, y: x * matrix.b + y * matrix.d + matrix.f });
  const length = line.getTotalLength();
  const tip = [...head.getAttribute('d').matchAll(/-?[\d.]+/g)].map(Number);
  const [kind, names] = group.dataset.edge.split(':');
  const [first, second] = names.split('>');
  const [from, to] = kind === 'read' ? [`fact:${first}`, `rule:${second}`] : [`rule:${first}`, `fact:${second}`];
  const box = key => document.querySelector(`[data-node="${CSS.escape(key)}"]`).getBoundingClientRect().toJSON();
  return {
    edge: group.dataset.edge, line: shows(line), head: shows(head), subpaths: (line.getAttribute('d').match(/M/gi) ?? []).length, length,
    start: screen(line.getPointAtLength(0)), end: screen(line.getPointAtLength(length)), tip: screen({ x: tip[2], y: tip[3] }),
    from: box(from), to: box(to),
  };
}));

/** The canvas's motion: whether its frame loop runs, the frames it has drawn, and each node's offset from its saved position. */
const motion = page => page.evaluate(() => window.infergoCanvas.motion());

/** Waits until the canvas has stopped moving by itself: no node is off its saved position and no frame is pending. */
const atRest = page => expect.poll(async () => (await motion(page)).running).toBe(false);

/** Presses at `from`, moves to `to` in steps, and releases. Returns without waiting for anything to settle. */
async function drag(page, from, to, { steps = 14 } = {}) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps });
  await page.mouse.up();
}

/** Drags a toolbar tile (`rule` or `input`) onto a client point. */
async function dragTile(page, kind, to) {
  const from = await centre(page.locator(`[data-palette="${kind}"]`));
  await drag(page, from, to);
}

/** The form a toolbar drop opens: the name field, and for an input the type field. */
const nameField = page => page.locator('.placeholder input.placeholder-field').first();
const typeField = page => page.locator('.placeholder input.placeholder-type');

/**
 * A client point where a press lands on the node's own body: not on its out
 * port or a button, and not on another node drawn over it. In the overview a
 * rule's label (the card grown to hold its name) covers the left part of the
 * result stacked under it, so the point is tried from the left end to the
 * right.
 */
async function bodyPoint(page, key) {
  const point = await node(page, key).evaluate(element => {
    const box = element.getBoundingClientRect();
    const y = box.top + box.height / 2;
    for (const fraction of [0, 0.2, 0.4, 0.6, 0.75, 0.9]) {
      const x = box.left + Math.min(12, box.width / 4) + (box.width - 2 * Math.min(12, box.width / 4)) * fraction;
      const hit = document.elementFromPoint(x, y);
      if (hit?.closest('[data-node]') === element && !hit.closest('[data-port], button')) return { x, y };
    }
    return undefined;
  });
  if (!point) throw new Error(`no point on the body of ${key} that nothing covers`);
  return point;
}

/**
 * Drags a node `distance` screen pixels (default 90 across, 60 down) towards
 * the middle of the canvas, away from the edges where a drag would pan the
 * view. Returns the screen offset it moved by.
 */
async function moveTowardCentre(page, key, distance = { x: 90, y: 60 }) {
  const view = await page.locator('[data-drop-zone="canvas"]').boundingBox();
  // Below the detail floor a move is followed by new looks; grab the node where it is drawn once they are decided.
  await nodeBoxesAtRest(page);
  const grab = await bodyPoint(page, key);
  const offset = {
    x: grab.x < view.x + view.width / 2 ? distance.x : -distance.x,
    y: grab.y < view.y + view.height / 2 ? distance.y : -distance.y,
  };
  await drag(page, grab, { x: grab.x + offset.x, y: grab.y + offset.y });
  return offset;
}

/**
 * A client point on a wire that nothing else covers, for clicking it. Tries a
 * few places along the curve, since a node or another wire may sit on the middle.
 */
async function wirePoint(page, id) {
  // The looks of the nodes, and so the wires' routes, are decided a moment after the view stops; aim once they are.
  await nodeBoxesAtRest(page);
  const point = await page.evaluate(edge => {
    const group = document.querySelector(`[data-edge="${edge}"]`);
    const path = group.querySelector('.wire-hit');
    const length = path.getTotalLength();
    const matrix = path.getScreenCTM();
    for (const fraction of [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8]) {
      const at = path.getPointAtLength(length * fraction);
      const x = at.x * matrix.a + at.y * matrix.c + matrix.e, y = at.x * matrix.b + at.y * matrix.d + matrix.f;
      if (document.elementFromPoint(x, y)?.closest('[data-edge]') === group) return { x, y };
    }
    return undefined;
  }, id);
  if (!point) throw new Error(`no free point on wire ${id}`);
  return point;
}

/** Hovers a node so its ports show, then returns the centre of its out port. */
async function outPort(page, key) {
  await node(page, key).hover();
  const port = node(page, key).locator('[data-port="out"]');
  await expect(port).toBeVisible();
  return centre(port);
}

/** Picks the fact up by its out port and returns without releasing, so the page can be inspected while aiming. */
async function pullFrom(page, key, to) {
  const from = await outPort(page, key);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 16 });
}

/** Selects a node by clicking its name. */
async function select(page, key) {
  await node(page, key).locator('.node-name').click();
}

/** The inspector, and its heading: the name of the selected rule or fact. Each of the three views has a heading, and only the shown one has text. */
const inspector = page => page.locator('#inspector');
const inspectorTitle = page => page.locator('#inspector .inspector-view:not([hidden]) .inspector-title');

/** Selects a node and checks the inspector shows it. Names show only from zoom 0.8 up (the detail tier), so it zooms in to there first. */
async function inspect(page, key) {
  await showNode(page, key, 0.85);
  await select(page, key);
  await expect(page.locator('#inspector')).toHaveAttribute('data-kind', key.startsWith('rule:') ? 'rule' : 'fact');
  await expect(inspectorTitle(page)).toHaveText(key.slice(key.indexOf(':') + 1));
}

/** The context menu (one element, kept on <body>), and its row with `data-menu-item` id. */
const menu = page => page.locator('#menu');
const menuItem = (page, id) => page.locator(`#menu [data-menu-item="${id}"]`);

/** Asserts nothing is wider than the viewport. */
async function expectFits(page) {
  const found = await page.evaluate(() => {
    return { scroll: document.documentElement.scrollWidth, inner: window.innerWidth };
  });
  expect(found.scroll).toBeLessThanOrEqual(found.inner);
}

const test = base.extend({
  // The running editor for this test. Torn down even when the test fails.
  editor: async ({}, use) => {
    const editor = await startEditor();
    try { await use(editor); } finally {
      // Ctrl+C is the documented way to stop the editor, and it must exit cleanly.
      const code = await editor.stop();
      expect(code, `infergen edit exited with ${code}; its stderr:\n${editor.server.stderr()}`).toBe(0);
    }
  },
  // A page already open on the editor's URL with the token.
  app: async ({ page, editor }, use) => {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(editor.url);
    await ready(page);
    await use(page);
    expect(errors).toEqual([]);
  },
});

module.exports = {
  test, expect, startEditor, ready, settled, showNodes, wirePoint, bonusRules, bonusNodes, changedLines, commentLines,
  node, ruleNode, factNode, wire, readWire, produceWire, positions, transform, toast, fit, centre, showNode,
  toCanvas, nodeBoxes, nodeBoxesAtRest, overlappingBoxes, zoomTo, nodesOnScreen, viewAtRest, tier, emptySpot, drag, dragTile, drawnWires, motion, atRest, nameField, typeField, moveTowardCentre, pullFrom, select, inspect, inspector, inspectorTitle, expectFits,
  menu, menuItem,
};
