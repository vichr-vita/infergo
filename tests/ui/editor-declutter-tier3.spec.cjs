// Tier 3 decluttering: toggleable Compact Results (D2) and Collapsible File Clusters.
const { spawn } = require('node:child_process');
const { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { binaryPath, repoRoot, workRoot } = require('./editor-binary.cjs');
const {
  test, expect, ruleNode, factNode, readWire, produceWire, fit, emptySpot,
  nodeBoxesAtRest, overlappingBoxes, positions, transform, settled,
  centre, drag,
} = require('./editor-fixture.cjs');

test.describe.configure({ timeout: 90_000 });

/** Builds a clean 3-rule-file Go ruleset with shared inputs flowing into alpha.go, beta.go, and decision.go. */
async function startMultiFileEditor() {
  mkdirSync(workRoot, { recursive: true });
  const dir = mkdtempSync(join(workRoot, 'tier3-'));
  writeFileSync(join(dir, 'go.mod'), [
    'module example.com/tier3', '', 'go 1.26.0', '',
    'require github.com/vichr-vita/infergo v0.0.0', '',
    `replace github.com/vichr-vita/infergo => ${process.env.INFERGO_ROOT || repoRoot}`, '',
  ].join('\n'));
  cpSync(join(repoRoot, 'go.sum'), join(dir, 'go.sum'));

  writeFileSync(join(dir, 'facts.go'), `package tier3

type Inputs struct {
	Region string \`fact:"region"\`
	Tier   string \`fact:"tier"\`
	Seed   uint64 \`fact:"seed"\`
}

type Outputs struct {
	Summary uint64 \`fact:"summary"\`
}
`);
  writeFileSync(join(dir, 'alpha.go'), `package tier3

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
  writeFileSync(join(dir, 'beta.go'), `package tier3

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
  writeFileSync(join(dir, 'decision.go'), `package tier3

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
    layout: () => (existsSync(join(dir, 'infergo.layout.json')) ? JSON.parse(readFileSync(join(dir, 'infergo.layout.json'), 'utf8')) : undefined),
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

test('single-file bonus ruleset defaults to standard view with no file cluster controls', async ({ app: page }) => {
  await fit(page);
  await nodeBoxesAtRest(page);
  await expect(page.locator('[data-action="compact"]')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('[data-node^="fact:"]')).toHaveCount(40);
  await expect(page.locator('[data-collapse-file]')).toHaveCount(0);
  await expect(page.locator('.node-cluster')).toHaveCount(0);
});

test('D2: Compact Results folds 1:1 derived facts into rule cards, routes wires from rules, carries v1 positions on drag, and persists across reload', async ({ app: page, editor }) => {
  const compactButton = page.locator('[data-action="compact"]');
  await expect(compactButton).toHaveAttribute('aria-pressed', 'false');

  // Toggle Compact Results ON (view-only: must not create infergo.layout.json).
  await compactButton.click();
  await expect(compactButton).toHaveAttribute('aria-pressed', 'true');
  expect(editor.exists('infergo.layout.json')).toBe(false);

  // 21 1:1 derived facts fold into their rules; 14 inputs + 5 requested outputs remain separate pills.
  await expect(page.locator('[data-node^="fact:"]')).toHaveCount(19);
  await expect(factNode(page, 'cappedBonusCents')).toHaveCount(0);
  await expect(produceWire(page, 'CappedBonus', 'cappedBonusCents')).toHaveCount(0);
  await expect(factNode(page, 'finalBonusCents')).toBeVisible();
  await expect(factNode(page, 'salaryCents')).toBeVisible();

  // Inline result chips render inside producer rule cards with zero text truncation.
  const cappedRule = ruleNode(page, 'CappedBonus');
  const cappedChip = cappedRule.locator('[data-compact-fact="cappedBonusCents"]');
  await expect(cappedRule).toHaveClass(/has-compact-results/);
  await expect(cappedChip).toBeVisible();
  await expect(cappedChip).toHaveText('cappedBonusCents');
  expect(await page.evaluate(() => window.infergoCanvas.truncated())).toEqual([]);

  await fit(page);
  await nodeBoxesAtRest(page);
  expect(await page.evaluate(() => window.infergoCanvas.truncated())).toEqual([]);

  // Read wire from folded fact originates cleanly at the owning producer rule's right edge.
  const wireStart = await page.evaluate(() => {
    const wire = document.querySelector('.graph-wires:not(.graph-wires-top) [data-edge="read:cappedBonusCents>FinalBonus"]');
    const line = wire.querySelector('.wire-line');
    const rule = document.querySelector('[data-node="rule:CappedBonus"]');
    const target = document.querySelector('[data-node="rule:FinalBonus"]');
    const m = line.getScreenCTM();
    const p0 = line.getPointAtLength(0);
    const p1 = line.getPointAtLength(line.getTotalLength());
    const s = new DOMPoint(p0.x, p0.y).matrixTransform(m);
    const e = new DOMPoint(p1.x, p1.y).matrixTransform(m);
    return {
      start: { x: s.x, y: s.y },
      end: { x: e.x, y: e.y },
      rule: rule.getBoundingClientRect().toJSON(),
      target: target.getBoundingClientRect().toJSON(),
    };
  });
  expect(Math.abs(wireStart.start.x - wireStart.rule.right)).toBeLessThan(2);
  expect(wireStart.start.y).toBeGreaterThanOrEqual(wireStart.rule.top - 1);
  expect(wireStart.start.y).toBeLessThanOrEqual(wireStart.rule.bottom + 1);
  expect(Math.abs(wireStart.end.y - (wireStart.target.top + wireStart.target.height / 2))).toBeLessThan(2);

  // Clicking an inline result chip selects that fact and opens the Fact inspector.
  await cappedChip.click();
  await expect(cappedChip).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#inspector .inspector-view:not([hidden]) .inspector-title')).toHaveText('cappedBonusCents');

  // Clear selection, zoom to fit, and drag CappedBonus — its folded fact v1 position translates by the exact same (dx, dy).
  const spot = await emptySpot(page);
  await page.mouse.click(spot.x, spot.y);
  await fit(page);
  await nodeBoxesAtRest(page);
  const beforePos = await positions(page);
  const startPoint = await centre(cappedRule);
  await drag(page, startPoint, { x: startPoint.x + 24, y: startPoint.y - 30 });
  await nodeBoxesAtRest(page);
  const afterPos = await positions(page);

  const dx = afterPos['rule:CappedBonus'].x - beforePos['rule:CappedBonus'].x;
  const dy = afterPos['rule:CappedBonus'].y - beforePos['rule:CappedBonus'].y;
  expect(Math.hypot(dx, dy)).toBeGreaterThan(10);
  expect(afterPos['fact:cappedBonusCents'].x - beforePos['fact:cappedBonusCents'].x).toBe(dx);
  expect(afterPos['fact:cappedBonusCents'].y - beforePos['fact:cappedBonusCents'].y).toBe(dy);

  // Saved infergo.layout.json remains strict v1 with valid coordinates for all 66 nodes.
  await expect.poll(() => editor.exists('infergo.layout.json')).toBe(true);
  const saved = editor.layout();
  expect(saved.version).toBe(1);
  expect(Object.keys(saved.nodes)).toHaveLength(66);
  expect(saved.nodes['fact:cappedBonusCents'].x - beforePos['fact:cappedBonusCents'].x).toBe(dx);
  expect(saved.nodes['fact:cappedBonusCents'].y - beforePos['fact:cappedBonusCents'].y).toBe(dy);

  // Compact Results preference persists across page reload.
  await page.reload();
  await expect(page.locator('#app')).toBeVisible();
  await expect(page.locator('[data-action="compact"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[data-node^="fact:"]')).toHaveCount(19);
  await expect(factNode(page, 'cappedBonusCents')).toHaveCount(0);

  // Keyboard shortcut C toggles Compact Results back OFF, restoring cappedBonusCents neatly docked under CappedBonus.
  await page.keyboard.press('c');
  await expect(page.locator('[data-action="compact"]')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('[data-node^="fact:"]')).toHaveCount(40);
  await expect(factNode(page, 'cappedBonusCents')).toBeVisible();
  const restored = await positions(page);
  expect(restored['fact:cappedBonusCents'].x).toBe(restored['rule:CappedBonus'].x + 16);
  expect(restored['fact:cappedBonusCents'].y).toBe(restored['rule:CappedBonus'].y + 42);
});

test('File Clusters: collapse/expand, aggregated wires + error propagation, cluster drag translating v1 positions, Find auto-expand, and reload persistence', async ({ page }) => {
  const server = await startMultiFileEditor();
  try {
    await page.goto(server.url);
    await multiReady(page);
    await fit(page);
    await nodeBoxesAtRest(page);

    // Every file frame in the multi-file ruleset has a collapse button.
    for (const file of ['alpha.go', 'beta.go', 'decision.go']) {
      await expect(page.locator(`[data-collapse-file="${file}"]`)).toBeVisible();
    }

    // Collapse alpha.go via its file frame button (view-only: does not create infergo.layout.json).
    await page.locator('[data-collapse-file="alpha.go"]').click();
    await nodeBoxesAtRest(page);
    expect(server.exists('infergo.layout.json')).toBe(false);

    // Passive frame, member rules/facts, and intra-file wires hide; shared inputs stay visible on the left.
    await expect(page.locator('.graph-group[data-group="alpha.go"]')).toHaveCount(0);
    await expect(page.locator('.graph-group[data-group="beta.go"]')).toHaveCount(1);
    await expect(ruleNode(page, 'AlphaOne')).toHaveCount(0);
    await expect(factNode(page, 'alphaOne')).toHaveCount(0);
    await expect(factNode(page, 'region')).toBeVisible();
    await expect(factNode(page, 'tier')).toBeVisible();
    await expect(factNode(page, 'seed')).toBeVisible();

    // Cluster card renders cleanly with filename, rule count pill, expand button, and zero truncation.
    const cluster = page.locator('.node-cluster[data-cluster="alpha.go"]');
    await expect(cluster).toBeVisible();
    await expect(cluster.locator('.node-name')).toHaveText('alpha.go');
    await expect(cluster.locator('.cluster-count')).toHaveText('3 rules');
    await expect(cluster.locator('[data-expand-file="alpha.go"]')).toBeVisible();
    expect(await page.evaluate(() => window.infergoCanvas.truncated())).toEqual([]);

    // Aggregated external wires group by endpoint pair with accurate counts and midpoint badges.
    const toDecision = page.locator('.graph-wires:not(.graph-wires-top) [data-cluster-wire="cluster:alpha.go>rule:AssembleDecision"]');
    const fromRegion = page.locator('.graph-wires:not(.graph-wires-top) [data-cluster-wire="fact:region>cluster:alpha.go"]');
    await expect(toDecision).toHaveAttribute('data-cluster-count', '3');
    await expect(toDecision.locator('.wire-count-text')).toHaveText('3');
    await expect(fromRegion).toHaveAttribute('data-cluster-count', '3');
    await expect(fromRegion.locator('.wire-count-text')).toHaveText('3');

    // Error propagation: a type mismatch inside collapsed alpha.go surfaces on the cluster card and aggregated wire.
    server.editOutside('alpha.go', 'func AlphaOne(region string, tier string, seed uint64)', 'func AlphaOne(region int, tier string, seed uint64)');
    await expect(page.locator('[data-action="problems"]')).not.toHaveAttribute('data-errors', '0');
    await settled(page);
    await expect(cluster).toHaveClass(/has-error/);
    await expect(cluster.locator('.node-badge.badge-error')).toBeVisible();
    await expect(fromRegion).toHaveClass(/error/);

    // Restore alpha.go cleanly before testing drag & persistence.
    server.editOutside('alpha.go', 'func AlphaOne(region int, tier string, seed uint64)', 'func AlphaOne(region string, tier string, seed uint64)');
    await expect(page.locator('[data-action="problems"]')).toHaveAttribute('data-errors', '0');
    await settled(page);
    await expect(cluster).not.toHaveClass(/has-error/);
    await expect(fromRegion).not.toHaveClass(/error/);

    // Dragging the cluster card translates every member's v1 position by the exact same (dx, dy) and saves pure v1 layout.
    const membersBefore = await positions(page);
    const clusterCentre = await centre(cluster);
    const betaCentre = await centre(ruleNode(page, 'BetaOne'));
    const dragDy = clusterCentre.y < betaCentre.y ? -40 : 40;
    await drag(page, clusterCentre, { x: clusterCentre.x - 24, y: clusterCentre.y + dragDy });
    await nodeBoxesAtRest(page);
    const membersAfter = await positions(page);
    const alphaMembers = ['rule:AlphaOne', 'rule:AlphaTwo', 'rule:AlphaThree', 'fact:alphaOne', 'fact:alphaTwo', 'fact:alphaThree'];
    const dx = membersAfter['rule:AlphaOne'].x - membersBefore['rule:AlphaOne'].x;
    const dy = membersAfter['rule:AlphaOne'].y - membersBefore['rule:AlphaOne'].y;
    expect(Math.hypot(dx, dy)).toBeGreaterThan(10);
    for (const key of alphaMembers) {
      expect(membersAfter[key].x - membersBefore[key].x, `${key} dx`).toBe(dx);
      expect(membersAfter[key].y - membersBefore[key].y, `${key} dy`).toBe(dy);
    }
    // Untouched beta.go members did not drift.
    expect(membersAfter['rule:BetaOne']).toEqual(membersBefore['rule:BetaOne']);

    await expect.poll(() => server.exists('infergo.layout.json')).toBe(true);
    const saved = server.layout();
    expect(saved.version).toBe(1);
    expect(Object.keys(saved.nodes).some(key => key.startsWith('cluster:'))).toBe(false);
    expect(saved.nodes['rule:AlphaTwo']).toEqual(membersAfter['rule:AlphaTwo']);

    // Collapsed cluster preference persists across page reload.
    await page.reload();
    await expect(page.locator('#app')).toBeVisible();
    await expect(page.locator('.node-cluster[data-cluster="alpha.go"]')).toBeVisible();
    await expect(ruleNode(page, 'AlphaOne')).toHaveCount(0);

    // Expanding via the cluster's Expand button restores all members at their exact translated positions.
    await page.locator('[data-expand-file="alpha.go"]').click();
    await nodeBoxesAtRest(page);
    await expect(page.locator('.node-cluster[data-cluster="alpha.go"]')).toHaveCount(0);
    await expect(ruleNode(page, 'AlphaOne')).toBeVisible();
    const afterExpand = await positions(page);
    for (const key of alphaMembers) expect(afterExpand[key]).toEqual(membersAfter[key]);

    // Collapse again and verify Find (/) targeting a hidden member auto-expands the cluster.
    await page.locator('[data-collapse-file="alpha.go"]').click();
    await expect(page.locator('.node-cluster[data-cluster="alpha.go"]')).toBeVisible();
    await page.keyboard.press('/');
    await page.locator('#find').fill('AlphaTwo');
    await expect(page.locator('.node-cluster[data-cluster="alpha.go"]')).toHaveCount(0);
    await expect(ruleNode(page, 'AlphaTwo')).toBeVisible();
    await expect(ruleNode(page, 'AlphaTwo')).toHaveAttribute('data-find-current', '');
    await page.locator('#find').press('Escape');

    // Collapse again and verify double-clicking the cluster card expands it cleanly.
    await page.locator('[data-collapse-file="alpha.go"]').click();
    const clusterAgain = page.locator('.node-cluster[data-cluster="alpha.go"]');
    await expect(clusterAgain).toBeVisible();
    await clusterAgain.locator('.node-name').dblclick();
    await expect(clusterAgain).toHaveCount(0);
    await expect(ruleNode(page, 'AlphaOne')).toBeVisible();
  } finally {
    expect(await server.stop()).toBe(0);
  }
});
