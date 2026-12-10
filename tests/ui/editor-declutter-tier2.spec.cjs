// Tier 2 decluttering: multi-file band layout + passive file frames (C1),
// shared-trunk orthogonal bus routing (A2), and opt-in hub wire folding (A3).
const { spawn } = require('node:child_process');
const { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { binaryPath, repoRoot, workRoot } = require('./editor-binary.cjs');
const {
  test, expect, ruleNode, factNode, readWire, fit, emptySpot,
  nodeBoxesAtRest, overlappingBoxes, drawnWires, transform, settled,
  centre, drag,
} = require('./editor-fixture.cjs');

test.describe.configure({ timeout: 90_000 });

/** Builds a clean 3-rule-file Go ruleset with two 6-reader broadcast hubs and one 6-read aggregator hub. */
async function startMultiFileEditor() {
  mkdirSync(workRoot, { recursive: true });
  const dir = mkdtempSync(join(workRoot, 'tier2-'));
  writeFileSync(join(dir, 'go.mod'), [
    'module example.com/tier2', '', 'go 1.26.0', '',
    'require github.com/vichr-vita/infergo v0.0.0', '',
    `replace github.com/vichr-vita/infergo => ${process.env.INFERGO_ROOT || repoRoot}`, '',
  ].join('\n'));
  cpSync(join(repoRoot, 'go.sum'), join(dir, 'go.sum'));

  writeFileSync(join(dir, 'facts.go'), `package tier2

type Inputs struct {
	Region string \`fact:"region"\`
	Tier   string \`fact:"tier"\`
	Seed   uint64 \`fact:"seed"\`
}

type Outputs struct {
	Summary uint64 \`fact:"summary"\`
}
`);
  writeFileSync(join(dir, 'alpha.go'), `package tier2

// AlphaOne computes the first alpha metric.
func AlphaOne(region string, tier string, seed uint64) (alphaOne uint64) {
	_ = region
	return seed + uint64(len(tier))
}

// AlphaTwo computes the second alpha metric.
func AlphaTwo(region string, tier string, alphaOne uint64) (alphaTwo uint64) {
	return alphaOne + uint64(len(region)+len(tier))
}

// AlphaThree computes the third alpha metric.
func AlphaThree(region string, tier string, alphaTwo uint64) (alphaThree uint64) {
	return alphaTwo + uint64(len(region)+len(tier))
}
`);
  writeFileSync(join(dir, 'beta.go'), `package tier2

// BetaOne computes the first beta metric.
func BetaOne(region string, tier string, seed uint64) (betaOne uint64) {
	return seed + uint64(len(region)+len(tier))
}

// BetaTwo computes the second beta metric.
func BetaTwo(region string, tier string, betaOne uint64) (betaTwo uint64) {
	return betaOne + uint64(len(region)+len(tier))
}

// BetaThree computes the third beta metric.
func BetaThree(region string, tier string, betaTwo uint64) (betaThree uint64) {
	return betaTwo + uint64(len(region)+len(tier))
}
`);
  writeFileSync(join(dir, 'decision.go'), `package tier2

// AssembleDecision aggregates all alpha and beta metrics.
func AssembleDecision(alphaOne uint64, alphaTwo uint64, alphaThree uint64, betaOne uint64, betaTwo uint64, betaThree uint64) (assembled uint64) {
	return alphaOne + alphaTwo + alphaThree + betaOne + betaTwo + betaThree
}

// FinalSummary produces the requested summary output.
func FinalSummary(assembled uint64) (summary uint64) {
	return assembled + 1
}
`);

  const args = ['edit', '--rules', 'alpha.go,beta.go,decision.go', '--inputs', 'Inputs', '--outputs', 'Outputs', '--port', '0'];
  const child = spawn(binaryPath(), args, { cwd: dir, env: { ...process.env, INFERGEN_EDITOR: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', chunk => { stderr += chunk; });
  const exited = new Promise(done => child.once('exit', code => done(code)));
  const url = await new Promise((ok, fail) => {
    let out = '';
    child.stdout.on('data', chunk => {
      out += chunk;
      const match = out.match(/^(http:\/\/127\.0\.0\.1:\d+\/\S*)$/m);
      if (match) ok(match[1]);
    });
    child.once('error', fail);
    exited.then(code => fail(new Error(`infergen edit exited with ${code}:\n${stderr}`)));
  });

  return {
    dir,
    url,
    exists: name => existsSync(join(dir, name)),
    read: name => readFileSync(join(dir, name), 'utf8'),
    editOutside(name, from, to) {
      const target = join(dir, name);
      const before = readFileSync(target, 'utf8');
      if (!before.includes(from)) throw new Error(`${name} missing ${from}`);
      writeFileSync(target, before.replace(from, to));
    },
    async stop() {
      if (child.exitCode === null) child.kill('SIGINT');
      const code = await Promise.race([exited, new Promise(done => setTimeout(() => done('timeout'), 10_000))]);
      if (code === 'timeout') child.kill('SIGKILL');
      rmSync(dir, { recursive: true, force: true });
      return code;
    },
  };
}

async function multiReady(page) {
  await expect(page.locator('#app')).toBeVisible();
  await expect(page.locator('[data-node^="rule:"]')).toHaveCount(8);
  await expect(page.locator('#evaluator')).toHaveAttribute('data-state', /^(current|updated)$/);
}

test('single-file bonus ruleset draws no passive file frames and no hub fold badges', async ({ app: page }) => {
  await fit(page);
  await nodeBoxesAtRest(page);
  await expect(page.locator('.graph-group')).toHaveCount(0);
  await expect(page.locator('[data-hub-fold]:not([hidden])')).toHaveCount(0);
});

test('C1: multi-file ruleset renders non-overlapping file frames, frame labels toggle scope, and scattering auto-hides overlapping frames', async ({ page }) => {
  const server = await startMultiFileEditor();
  try {
    await page.goto(server.url);
    await multiReady(page);
    await fit(page);
    const boxes = await nodeBoxesAtRest(page);
    expect(overlappingBoxes(boxes)).toEqual([]);

    // All three rule-bearing files get passive frames beneath the wires.
    await expect(page.locator('.graph-group')).toHaveCount(3);
    for (const file of ['alpha.go', 'beta.go', 'decision.go']) {
      await expect(page.locator(`.graph-group[data-group="${file}"]`)).toBeVisible();
      await expect(page.locator(`.graph-group-label[data-group-file="${file}"]`)).toHaveText(file);
    }

    // Clicking a file frame label activates B2's file scope and dims non-scoped frames and rules.
    const alphaLabel = page.locator('.graph-group-label[data-group-file="alpha.go"]');
    await alphaLabel.click();
    await expect(alphaLabel).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#files [data-file="alpha.go"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.graph-group[data-group="alpha.go"]')).toHaveClass(/active/);
    await expect(page.locator('.graph-group[data-group="beta.go"]')).toHaveClass(/dim/);
    await expect(ruleNode(page, 'BetaOne')).toHaveClass(/dim/);
    await expect(ruleNode(page, 'AlphaOne')).not.toHaveClass(/dim/);

    // Clicking the same frame label again clears the scope.
    await alphaLabel.click();
    await expect(alphaLabel).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('.graph-group[data-group="beta.go"]')).not.toHaveClass(/dim/);

    // Scattering AlphaOne right onto BetaOne's band auto-hides alpha.go and beta.go frames while keeping decision.go visible.
    const grab = await centre(ruleNode(page, 'AlphaOne'));
    const target = await centre(ruleNode(page, 'BetaOne'));
    await drag(page, grab, { x: target.x + 12, y: target.y });
    await nodeBoxesAtRest(page);
    await expect(page.locator('.graph-group[data-group="alpha.go"]')).toHaveCount(0);
    await expect(page.locator('.graph-group[data-group="beta.go"]')).toHaveCount(0);
    await expect(page.locator('.graph-group[data-group="decision.go"]')).toHaveCount(1);
  } finally {
    expect(await server.stop()).toBe(0);
  }
});

test('A2: high-fan-out broadcast and high-fan-in aggregator hubs route via whole attached orthogonal bus wires with parallel trunks', async ({ page }) => {
  const server = await startMultiFileEditor();
  try {
    await page.goto(server.url);
    await multiReady(page);
    await fit(page);
    await nodeBoxesAtRest(page);

    // Every wire in the graph is whole, single-subpath, and cleanly attached to its source edge and target arrowhead.
    const { k } = await transform(page);
    const wires = await drawnWires(page);
    expect(wires.length).toBeGreaterThan(20);
    for (const wire of wires) {
      expect([wire.line, wire.head], `${wire.edge} visible`).toEqual([true, true]);
      expect(wire.subpaths, `${wire.edge} unbroken`).toBe(1);
      const { from: source, to: target } = wire;
      const outside = Math.hypot(Math.max(source.left - wire.start.x, 0, wire.start.x - source.right), Math.max(source.top - wire.start.y, 0, wire.start.y - source.bottom));
      const inside = Math.min(Math.abs(wire.start.x - source.left), Math.abs(wire.start.x - source.right), Math.abs(wire.start.y - source.top), Math.abs(wire.start.y - source.bottom));
      expect(Math.max(outside, inside), `${wire.edge} starts on source edge`).toBeLessThan(1.5);
      const middle = { x: target.left, y: target.top + target.height / 2 };
      expect(Math.hypot(wire.tip.x - middle.x, wire.tip.y - middle.y), `${wire.edge} arrowhead touches target`).toBeLessThan(1.5);
      expect(Math.hypot(wire.end.x - (middle.x - 6 * k), wire.end.y - middle.y), `${wire.edge} line reaches arrowhead`).toBeLessThan(1.5);
    }

    // Broadcast hubs (region, tier) and aggregator hub (AssembleDecision) use orthogonal bus routing with distinct parallel trunks.
    const busPaths = await page.locator('.graph-wires:not(.graph-wires-top) [data-route="bus"]').evaluateAll(groups =>
      groups.map(group => ({ edge: group.dataset.edge, d: group.querySelector('.wire-line').getAttribute('d') })));
    const regionBus = busPaths.filter(item => item.edge.startsWith('read:region>'));
    const tierBus = busPaths.filter(item => item.edge.startsWith('read:tier>'));
    const decisionBus = busPaths.filter(item => item.edge.endsWith('>AssembleDecision'));
    expect(regionBus.length).toBeGreaterThanOrEqual(4);
    expect(tierBus.length).toBeGreaterThanOrEqual(4);
    expect(decisionBus.length).toBeGreaterThanOrEqual(5);

    // Extract the vertical trunk X (first Q corner X) from orthogonal cornered paths and verify shared per-hub trunk & parallel offset.
    const trunkXOf = d => {
      const match = /Q(-?[\d.]+),/.exec(d);
      return match ? Number(match[1]) : null;
    };
    const regionTrunks = [...new Set(regionBus.map(item => trunkXOf(item.d)).filter(v => v !== null))];
    const tierTrunks = [...new Set(tierBus.map(item => trunkXOf(item.d)).filter(v => v !== null))];
    const decisionTrunks = [...new Set(decisionBus.map(item => trunkXOf(item.d)).filter(v => v !== null))];
    expect(regionTrunks).toHaveLength(1);
    expect(tierTrunks).toHaveLength(1);
    expect(decisionTrunks).toHaveLength(1);
    expect(Math.abs(regionTrunks[0] - tierTrunks[0])).toBeGreaterThanOrEqual(8);
  } finally {
    expect(await server.stop()).toBe(0);
  }
});

test('A3: foldable hubs show degree badges without truncation, fold/unfold resting wires with persistence, unfurl on hover/selection, and keep errors visible', async ({ page }) => {
  const server = await startMultiFileEditor();
  try {
    await page.goto(server.url);
    await multiReady(page);
    await fit(page);
    await nodeBoxesAtRest(page);

    // No node name is truncated despite the corner hub badges.
    expect(await page.evaluate(() => window.infergoCanvas.truncated())).toEqual([]);

    // Foldable hubs show degree badges; non-hubs do not.
    const regionBadge = factNode(page, 'region').locator('[data-hub-fold]');
    const assembleBadge = ruleNode(page, 'AssembleDecision').locator('[data-hub-fold]');
    await expect(regionBadge).toBeVisible();
    await expect(regionBadge).toHaveText('6');
    await expect(regionBadge).toHaveAttribute('aria-pressed', 'false');
    await expect(assembleBadge).toBeVisible();
    await expect(assembleBadge).toHaveText('6');
    await expect(factNode(page, 'seed').locator('[data-hub-fold]')).toBeHidden();

    // Clicking the degree badge folds fact:region's resting read wires without touching layout or Go files.
    await regionBadge.click();
    await expect(regionBadge).toHaveAttribute('aria-pressed', 'true');
    const empty = await emptySpot(page);
    await page.mouse.move(empty.x, empty.y);
    await expect.poll(() => page.locator('.graph-wires:not(.graph-wires-top) .wire.hub-folded').count()).toBe(6);
    const regionWire = readWire(page, 'region', 'AlphaOne').first();
    await expect(regionWire).toHaveClass(/hub-folded/);
    await expect.poll(() => regionWire.locator('.wire-line').evaluate(el => Number(getComputedStyle(el).opacity))).toBe(0);
    await expect.poll(() => regionWire.locator('.wire-hit').evaluate(el => getComputedStyle(el).pointerEvents)).toBe('none');
    expect(server.exists('infergo.layout.json')).toBe(false);

    // Hovering a directly wired rule immediately unfurls only its wire into .graph-wires-top.
    await ruleNode(page, 'AlphaOne').hover();
    await expect(regionWire).not.toHaveClass(/hub-folded/);
    await expect(page.locator('.graph-wires-top .wire')).toHaveCount(4); // region, tier, seed, alphaOne
    await expect(readWire(page, 'region', 'BetaThree').first()).toHaveClass(/hub-folded/);

    // Hovering the folded hub itself unfurls all 6 of its wires into .graph-wires-top.
    await factNode(page, 'region').hover();
    await expect.poll(() => page.locator('.graph-wires-top .wire').count()).toBe(6);

    // Leaving returns all 6 wires to .hub-folded.
    await page.mouse.move(empty.x, empty.y);
    await expect.poll(() => page.locator('.graph-wires:not(.graph-wires-top) .wire.hub-folded').count()).toBe(6);

    // Selecting downstream rule FinalSummary unfurls transitive lineage wires through the folded hub.
    await ruleNode(page, 'FinalSummary').click();
    await expect(regionWire).not.toHaveClass(/hub-folded/);
    await page.mouse.click(empty.x, empty.y);
    await expect.poll(() => page.locator('.graph-wires:not(.graph-wires-top) .wire.hub-folded').count()).toBe(6);

    // Folded state persists across page reload via localStorage (infergo.prefs:...).
    await page.reload();
    await multiReady(page);
    await fit(page);
    await nodeBoxesAtRest(page);
    await expect(factNode(page, 'region').locator('[data-hub-fold]')).toHaveAttribute('aria-pressed', 'true');
    const spotAfterReload = await emptySpot(page);
    await page.mouse.move(spotAfterReload.x, spotAfterReload.y);
    await expect.poll(() => page.locator('.graph-wires:not(.graph-wires-top) .wire.hub-folded').count()).toBe(6);

    // Error wires stay visible even while their hub is folded.
    server.editOutside('alpha.go', 'func AlphaOne(region string, tier string, seed uint64)', 'func AlphaOne(region int, tier string, seed uint64)');
    await expect(page.locator('[data-action="problems"]')).not.toHaveAttribute('data-errors', '0');
    await settled(page);
    const errorWire = readWire(page, 'region', 'AlphaOne').first();
    await expect(errorWire).toHaveClass(/error/);
    await expect(errorWire).not.toHaveClass(/hub-folded/);
    await expect(page.locator('.graph-wires:not(.graph-wires-top) .wire.hub-folded')).toHaveCount(5);

    // Clicking the inspector header's fold-hub toggle unfolds the hub cleanly.
    await factNode(page, 'region').click();
    const inspectorFold = page.locator('#inspector .inspector-view:not([hidden]) [data-action="fold-hub"]');
    await expect(inspectorFold).toBeVisible();
    await expect(inspectorFold).toHaveAttribute('aria-pressed', 'true');
    await inspectorFold.click();
    await expect(inspectorFold).toHaveAttribute('aria-pressed', 'false');
    await expect(factNode(page, 'region').locator('[data-hub-fold]')).toHaveAttribute('aria-pressed', 'false');
    await page.mouse.click(spotAfterReload.x, spotAfterReload.y);
    await expect(page.locator('.graph-wires:not(.graph-wires-top) .wire.hub-folded')).toHaveCount(0);
  } finally {
    expect(await server.stop()).toBe(0);
  }
});
