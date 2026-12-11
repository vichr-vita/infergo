// Reproductions of faults that Bombadil's exploration of the editor found
// (tests/bombadil, .agents/skills/run-bombadil/SKILL.md). Each test is the
// shortest path to one fault, written so that it does not depend on the fonts
// of the machine or on where a zoom leaves the pointer.
const { test, expect, fit, nodeBoxesAtRest, overlappingBoxes, readWire, tier, ruleNode, factNode, transform, toast, emptySpot, dragTile } = require('./editor-fixture.cjs');

/** How far the wire from `fact` into `rule` starts from the fact's drawn right edge, in canvas units. */
async function gapAtSource(page, fact, rule) {
  const { x, k } = await transform(page);
  return page.evaluate(({ fact, rule, x, k }) => {
    const view = document.querySelector('[data-drop-zone="canvas"]').getBoundingClientRect();
    const pill = document.querySelector(`.graph-nodes [data-node="fact:${fact}"]`).getBoundingClientRect();
    const line = document.querySelector(`.graph-wires [data-edge="read:${fact}>${rule}"] .wire-line`);
    return line.getPointAtLength(0).x - (pill.right - view.left - x) / k;
  }, { fact, rule, x, k });
}

/** The facts on screen whose resting name is cut short and that some rule reads, each with one of its readers. */
const shortenedFactsWithReaders = page => page.evaluate(() => {
  const found = [];
  for (const pill of document.querySelectorAll('.graph-nodes .node-fact.rest.shortened')) {
    const fact = pill.dataset.node.slice('fact:'.length);
    const wire = document.querySelector(`.graph-wires [data-edge^="read:${fact}>"]`);
    if (wire) found.push({ fact, rule: wire.dataset.edge.slice(`read:${fact}>`.length) });
  }
  return found;
});

// Found as a wire that started 20 to 42 canvas units right of its fact. A fact whose name is cut short at rest grows
// to its whole name while it is named, and its wires were drawn from that wider box and stayed there when the name
// was cut short again. The explorer got there by a zoom with the pointer on the fact; this takes the same steps with
// keyboard focus, which names a fact too and does not depend on where a zoom leaves the pointer.
test('a wire still starts at its fact after the fact showed its whole name through a zoom', async ({ app: page }) => {
  await fit(page);
  await nodeBoxesAtRest(page);
  // Which names are cut short depends on the fonts of the machine, so the fact is found, not named here: the first
  // one whose right edge, where its wires start, moves out by more than a few pixels when it shows its whole name.
  const candidates = await shortenedFactsWithReaders(page);
  expect(candidates.length, 'at Fit some fact a rule reads has its name cut short').toBeGreaterThan(0);
  const rightEdge = async pill => { const box = await pill.boundingBox(); return box.x + box.width; };
  let chosen;
  for (const candidate of candidates) {
    const pill = factNode(page, candidate.fact);
    const atRest = await rightEdge(pill);
    await pill.focus();
    await expect(pill).toHaveClass(/named/);
    if (await rightEdge(pill) > atRest + 6) { chosen = candidate; break; }
    await pill.blur();
    await expect(pill).not.toHaveClass(/named/);
  }
  expect(chosen, 'some shortened fact grows to the right when it shows its whole name').toBeTruthy();
  const pill = factNode(page, chosen.fact);

  // A zoom draws every wire again, while the fact still shows its whole name.
  await page.mouse.move(720, 450);
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -10);
  await page.keyboard.up('Control');
  await nodeBoxesAtRest(page);
  await expect(pill).toHaveClass(/named/);
  expect(Math.abs(await gapAtSource(page, chosen.fact, chosen.rule))).toBeLessThanOrEqual(2);

  // The name is cut short again, and the wire comes back with the pill's edge.
  await pill.blur();
  await expect(pill).not.toHaveClass(/named/);
  await nodeBoxesAtRest(page);
  await expect(pill).toHaveClass(/shortened/);
  expect(Math.abs(await gapAtSource(page, chosen.fact, chosen.rule))).toBeLessThanOrEqual(2);
});

// Found at 390 × 844, where the inspector is a sheet and the toast has no room beside the zoom group.
for (const { width, height } of [{ width: 320, height: 640 }, { width: 390, height: 844 }]) {
  test.describe(`${width} × ${height}`, () => {
    test.use({ viewport: { width, height } });

    test('a toast as wide as it gets covers neither the zoom group nor the toolbar', async ({ app: page }) => {
      await dragTile(page, 'input', await emptySpot(page));
      await page.keyboard.type('loyaltyYearsOfServiceAtTheCompany');
      await page.keyboard.press('Enter');
      await expect(toast(page)).toContainText('Added input');
      await expect(page.locator('#inspector')).toHaveAttribute('data-kind', 'fact');

      const shown = await toast(page).boundingBox();
      for (const selector of ['.graph-zoom', '.graph-toolbar']) {
        const control = await page.locator(selector).boundingBox();
        const apart = shown.x >= control.x + control.width || control.x >= shown.x + shown.width
          || shown.y >= control.y + control.height || control.y >= shown.y + shown.height;
        expect(apart, `the toast ${JSON.stringify(shown)} and ${selector} ${JSON.stringify(control)}`).toBe(true);
      }
      // A press on Fit reaches Fit.
      await page.locator('[data-action="fit"]').click();
    });
  });
}

test.describe('with the inspector as a sheet', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  // Found as a naming form that opened under the toast: the form went to the middle of the whole canvas, which the
  // sheet covers, and was pushed up to the sheet's edge, where the toast shows.
  test('a click on a tile opens its form in the middle of the canvas the sheet leaves free', async ({ app: page }) => {
    await ruleNode(page, 'TotalCompensation').focus();
    await page.keyboard.press(' ');
    await expect(page.locator('#inspector')).toHaveAttribute('data-kind', 'rule');
    await nodeBoxesAtRest(page);

    await page.locator('[data-palette="input"]').click();
    const form = await page.locator('.placeholder').boundingBox();
    const canvas = await page.locator('[data-drop-zone="canvas"]').boundingBox();
    const sheet = await page.locator('#inspector').boundingBox();
    const free = sheet.y - canvas.y;
    // Other nodes can push the form off the exact middle, so it is held to the middle half.
    const middle = form.y + form.height / 2 - canvas.y;
    expect(middle).toBeGreaterThan(free * 0.25);
    expect(middle).toBeLessThan(free * 0.75);
  });
});

// Found after EmploymentEligible was given exceptionalPerformance to read: Organize then drew TenureEligible's card,
// grown to hold its name, over the goodPerformance and employmentEligible pills, from zoom 0.35 to 0.38. Where a
// card runs out of room depends on how wide the machine's fonts draw the names, so the low end of the overview is
// checked at several zooms, not at the one where it was found.
test('after one more read and Organize, no two nodes overlap at the low end of the overview', async ({ app: page }) => {
  test.setTimeout(90_000);
  // The read is added the way the page adds one, without the drag, which is not what this is about.
  const added = await page.evaluate(async () => {
    const response = await fetch(`/api/apply${location.search}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ op: { op: 'add_read', rule: 'EmploymentEligible', fact: 'exceptionalPerformance', type: 'bool' } }),
    });
    return response.status;
  });
  expect(added).toBe(200);
  await expect(readWire(page, 'exceptionalPerformance', 'EmploymentEligible')).toHaveCount(1);

  await page.locator('[data-action="organize"]').click();
  await expect(toast(page)).toContainText('Organized');
  await fit(page);
  await page.mouse.move(720, 450);
  // From Fit a little way out, to the bottom of the overview, and then back in past Fit.
  const zooms = [];
  for (const wheel of [0, 3, 3, 3, 3, 3, 3, -30, -20, -20]) {
    if (wheel) {
      await page.keyboard.down('Control');
      await page.mouse.wheel(0, wheel);
      await page.keyboard.up('Control');
    }
    const boxes = await nodeBoxesAtRest(page);
    if (await tier(page) !== 'overview') continue;
    const { k } = await transform(page);
    zooms.push(k);
    expect(overlappingBoxes(boxes), `at zoom ${k.toFixed(3)}`).toEqual([]);
  }
  expect(zooms.length, `zooms checked: ${zooms.map(k => k.toFixed(3))}`).toBeGreaterThanOrEqual(5);
});
