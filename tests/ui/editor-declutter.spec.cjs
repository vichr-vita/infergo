// Tier 1 decluttering: resting wires behind cards (A1), transitive lineage
// highlight + isolate mode (B1), interactive file scope chips + richer Find
// (B2), quiet unnamed overview pills (D1), and state-aware minimap (E1).
const {
  test, expect, node, ruleNode, factNode, fit, inspect, inspector, emptySpot,
  nodeBoxesAtRest, viewAtRest, tier, transform, settled,
} = require('./editor-fixture.cjs');

test.describe.configure({ timeout: 90_000 });

test('A1: resting wires (including .crosses) stay beneath cards, active wires promote to top, and Space --edge is calmed', async ({ app: page }) => {
  await fit(page);
  await nodeBoxesAtRest(page);
  // Move pointer onto empty canvas so no hover or focus state lingers.
  const empty = await emptySpot(page);
  await page.mouse.move(empty.x, empty.y);
  await expect.poll(() => page.locator('.graph-wires-top .wire').count()).toBe(0);

  // Selecting a rule promotes its active/lineage wires to .graph-wires-top.
  await ruleNode(page, 'TenureAward').click();
  await expect(ruleNode(page, 'TenureAward')).toHaveClass(/selected/);
  await expect.poll(() => page.locator('.graph-wires-top .wire').count()).toBeGreaterThan(2);

  // Clear selection and move focus/pointer away: top wires return to 0.
  await page.mouse.click(empty.x, empty.y);
  await page.evaluate(() => document.activeElement?.blur());
  await expect.poll(() => page.locator('.graph-wires-top .wire').count()).toBe(0);

  // Switch to Space mode and verify --edge has calmed resting opacity (~38%).
  await page.locator('[data-action="theme"]').click();
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe('space');
  const edgeToken = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--edge').trim());
  const alphaMatch = edgeToken.match(/\/\s*([\d.]+)(%?)\s*\)$/);
  expect(alphaMatch, `Space --edge has alpha: ${edgeToken}`).not.toBeNull();
  const alpha = Number(alphaMatch[1]) / (alphaMatch[2] ? 100 : 1);
  expect(alpha).toBeGreaterThanOrEqual(0.32);
  expect(alpha).toBeLessThanOrEqual(0.42);
});

test('B1: selecting highlights transitive lineage, dims background cleanly, keeps dimmed nodes clickable, and F isolates with layered Esc', async ({ app: page }) => {
  await fit(page);
  await nodeBoxesAtRest(page);
  const empty = await emptySpot(page);
  await page.mouse.move(empty.x, empty.y);
  await page.waitForTimeout(300);

  // Hovering with nothing selected gently dims non-incident wires.
  await ruleNode(page, 'TenureAward').hover();
  await expect.poll(() => page.locator('.graph-wires:not(.graph-wires-top) .wire.hover-dim').count()).toBeGreaterThan(10);
  await page.mouse.move(empty.x, empty.y);
  await expect.poll(() => page.locator('.graph-wires:not(.graph-wires-top) .wire.hover-dim').count()).toBe(0);

  // Click TenureAward at Fit (keeping all nodes in view): direct neighbours get .near, transitive FinalBonus gets .lineage, unrelated ConductClear dims.
  await ruleNode(page, 'TenureAward').click();
  await expect(ruleNode(page, 'TenureAward')).toHaveClass(/selected/);
  await expect(factNode(page, 'tenureMonths')).toHaveClass(/near/);
  await expect(factNode(page, 'tenureAwardCents')).toHaveClass(/near/);
  await expect(ruleNode(page, 'FinalBonus')).toHaveClass(/lineage/);
  await expect(factNode(page, 'finalBonusCents')).toHaveClass(/lineage/);
  await expect(ruleNode(page, 'ConductClear')).toHaveClass(/dim/);
  await expect(ruleNode(page, 'ConductClear')).not.toHaveClass(/isolated-out/);

  // Unrelated wire dims strongly (opacity 0.12).
  const unrelatedWire = page.locator('.graph-wires:not(.graph-wires-top) [data-edge="produce:ConductClear>conductClear"]');
  await expect(unrelatedWire).toHaveClass(/dim-strong/);
  await expect.poll(() => unrelatedWire.locator('.wire-line').evaluate(el => Number(getComputedStyle(el).opacity))).toBeCloseTo(0.12, 2);

  // Dimmed nodes stay clickable so one click switches selection.
  const conductPtr = await ruleNode(page, 'ConductClear').evaluate(el => getComputedStyle(el).pointerEvents);
  expect(conductPtr).toBe('auto');
  await ruleNode(page, 'ConductClear').click();
  await expect(ruleNode(page, 'ConductClear')).toHaveClass(/selected/);
  await expect(ruleNode(page, 'TenureAward')).toHaveClass(/dim/);

  // Switch back to TenureAward and press F to enter isolate mode.
  await ruleNode(page, 'TenureAward').click();
  await expect(ruleNode(page, 'TenureAward')).toHaveClass(/selected/);
  const isolateBtn = page.locator('#inspector .inspector-view:not([hidden]) [data-action="isolate"]');
  await expect(isolateBtn).toHaveAttribute('aria-pressed', 'false');
  const beforeIso = await viewAtRest(page);
  await page.keyboard.press('f');
  await expect(isolateBtn).toHaveAttribute('aria-pressed', 'true');
  await expect(ruleNode(page, 'ConductClear')).toHaveClass(/isolated-out/);
  await expect.poll(() => ruleNode(page, 'ConductClear').evaluate(el => Number(getComputedStyle(el).opacity))).toBeCloseTo(0.04, 2);
  const isoPtr = await ruleNode(page, 'ConductClear').evaluate(el => getComputedStyle(el).pointerEvents);
  expect(isoPtr).toBe('none');
  // Viewport glided to frame the isolated lineage.
  await expect.poll(async () => {
    const now = await transform(page);
    return Math.abs(now.k - beforeIso.k) + Math.abs(now.x - beforeIso.x) + Math.abs(now.y - beforeIso.y);
  }).toBeGreaterThan(1);

  // First Esc exits isolate mode while keeping TenureAward selected and inspector open.
  await page.keyboard.press('Escape');
  await expect(isolateBtn).toHaveAttribute('aria-pressed', 'false');
  await expect(ruleNode(page, 'TenureAward')).toHaveClass(/selected/);
  await expect(ruleNode(page, 'ConductClear')).not.toHaveClass(/isolated-out/);
  await expect(inspector(page)).toBeVisible();

  // Clicking the isolate toggle button works too, and clicking empty canvas clears both selection and isolate.
  await isolateBtn.click();
  await expect(isolateBtn).toHaveAttribute('aria-pressed', 'true');
  const spot = await emptySpot(page);
  await page.mouse.click(spot.x, spot.y);
  await expect(inspector(page)).toBeHidden();
  await expect(ruleNode(page, 'ConductClear')).not.toHaveClass(/isolated-out/);
  await expect(ruleNode(page, 'ConductClear')).not.toHaveClass(/dim/);
});

test('B2: interactive file scope chips filter rules & ruleless contract files, support multi-select, Esc, dblclick fit, and richer Find', async ({ app: page }) => {
  await fit(page);
  await nodeBoxesAtRest(page);

  const bonusChip = page.locator('#files [data-file="bonus.go"]');
  const factsChip = page.locator('#files [data-file="facts.go"]');
  await expect(bonusChip).toBeVisible();
  await expect(factsChip).toBeVisible();

  // Single-click facts.go (ruleless contract file): inputs and requested outputs stay crisp, direct rules get .scope-boundary, intermediate rules dim.
  await factsChip.click();
  await expect(factsChip).toHaveAttribute('aria-pressed', 'true');
  await expect(factNode(page, 'salaryCents')).not.toHaveClass(/dim|scope-boundary/);
  await expect(factNode(page, 'finalBonusCents')).not.toHaveClass(/dim|scope-boundary/);
  await expect(ruleNode(page, 'FinalBonus')).toHaveClass(/scope-boundary/);
  await expect(ruleNode(page, 'ProposedBonus')).toHaveClass(/dim/);

  // Shift-click bonus.go combines scopes: ProposedBonus becomes crisp too.
  await bonusChip.click({ modifiers: ['Shift'] });
  await expect(factsChip).toHaveAttribute('aria-pressed', 'true');
  await expect(bonusChip).toHaveAttribute('aria-pressed', 'true');
  await expect(ruleNode(page, 'ProposedBonus')).not.toHaveClass(/dim|scope-boundary/);

  // Single-click bonus.go scopes to bonus.go alone: rules + produced facts crisp, inputs are .scope-boundary.
  await bonusChip.click();
  await expect(bonusChip).toHaveAttribute('aria-pressed', 'true');
  await expect(factsChip).toHaveAttribute('aria-pressed', 'false');
  await expect(ruleNode(page, 'ProposedBonus')).not.toHaveClass(/dim|scope-boundary/);
  await expect(factNode(page, 'salaryCents')).toHaveClass(/scope-boundary/);

  // Esc clears file scope.
  await page.keyboard.press('Escape');
  await expect(bonusChip).toHaveAttribute('aria-pressed', 'false');
  await expect(factNode(page, 'salaryCents')).not.toHaveClass(/dim|scope-boundary/);

  // Double-click facts.go scopes to it and glides viewport to fit its nodes.
  await page.locator('[data-action="zoom-in"]').click();
  await page.locator('[data-action="zoom-in"]').click();
  const zoomed = await viewAtRest(page);
  await factsChip.dblclick();
  await expect(factsChip).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(async () => {
    const now = await transform(page);
    return Math.abs(now.k - zoomed.k) + Math.abs(now.x - zoomed.x) + Math.abs(now.y - zoomed.y);
  }).toBeGreaterThan(1);
  await page.keyboard.press('Escape');

  // Richer Find (/): matches rule.file, fact.type, and rule.requirement.
  await page.locator('#graph-root').focus();
  await page.keyboard.press('/');
  await page.keyboard.type('bonus.go');
  await expect(ruleNode(page, 'TenureAward')).not.toHaveClass(/dim/);
  await expect(factNode(page, 'salaryCents')).toHaveClass(/dim/);

  await page.locator('#find').fill('uint16');
  await expect(factNode(page, 'tenureMonths')).not.toHaveClass(/dim/);
  await expect(factNode(page, 'employeeID')).toHaveClass(/dim/);

  await page.locator('#find').fill('BR-05');
  await expect(ruleNode(page, 'EmploymentEligible')).not.toHaveClass(/dim/);
  await expect(ruleNode(page, 'FinalBonus')).toHaveClass(/dim/);
  await page.keyboard.press('Escape');
});

test('D1: unnamed overview pills show no ellipsis pseudo-element noise and reveal full name on hover', async ({ app: page }) => {
  await fit(page);
  expect(await tier(page)).toBe('overview');
  await nodeBoxesAtRest(page);

  const unnamed = page.locator('.graph-viewport.overview .node-fact:not(.rest):not(.named)');
  const count = await unnamed.count();
  expect(count).toBeGreaterThan(0);

  // None of the unnamed pills draw the old "..." ::before pseudo-element.
  const ellipsisContents = await unnamed.evaluateAll(elements =>
    elements.map(el => getComputedStyle(el, '::before').content).filter(content => content !== 'none' && content !== 'normal' && content !== '""'));
  expect(ellipsisContents).toEqual([]);

  // Hovering an unnamed pill still reveals its full name on demand.
  const firstKey = await unnamed.first().getAttribute('data-node');
  const pill = node(page, firstKey);
  await pill.hover();
  await expect(pill).toHaveClass(/named/);
  await expect(pill.locator('.node-name')).toBeVisible();
});

test('E1: minimap highlights outputs, errors, and active focus dimming, and adapts aspect ratio', async ({ app: page, editor }) => {
  // At first view (Actual size), the bonus graph extends off-screen so the minimap is visible.
  await viewAtRest(page);
  const minimap = page.locator('.graph-minimap');
  await expect(minimap).toBeVisible();

  // Landscape bonus graph renders a wide landscape minimap.
  const box = await minimap.boundingBox();
  expect(box.width).toBeGreaterThan(box.height);

  // Requested outputs have their own path in the minimap.
  await expect(minimap.locator('.minimap-outputs')).toHaveAttribute('d', /.+/);

  // Selecting a rule dims non-lineage nodes in the minimap too.
  await inspect(page, 'rule:TenureAward');
  await expect(minimap.locator('.minimap-dim').first()).toHaveAttribute('d', /.+/);
  await page.keyboard.press('Escape');

  // Introduce a compiler error and verify the minimap draws .minimap-errors.
  editor.editOutside('bonus.go', 'return tenureMonths >= 12', 'return missingFact >= 12');
  await expect(page.locator('[data-action="problems"]')).not.toHaveAttribute('data-errors', '0');
  await settled(page);
  await expect(minimap.locator('.minimap-errors')).toHaveAttribute('d', /.+/);
});
