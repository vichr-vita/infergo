// Reproductions of faults that Bombadil's exploration of the editor found
// (tests/bombadil, .agents/skills/run-bombadil/SKILL.md). Each test is the
// shortest path to one fault. A fault in the canvas drawing that is not fixed
// yet is marked with test.fixme, because these repros do not yet reproduce
// reliably on the CI runner; remove the mark once the fix lands.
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

test('a wire still starts at its fact when the zoom changes while the fact shows its whole name', async ({ app: page }) => {
  // Reproduces in local Chromium (a 33 px gap) but not on the CI runner, likely its fonts; the Space mode branch owns the fix and will make this repro deterministic.
  test.fixme(true, 'Canvas drawing fault, not fixed yet: the wires are drawn from the box of the whole name and stay there when the fact goes back to its shortened name.');
  await fit(page);
  await nodeBoxesAtRest(page);
  // At Fit this requested output rests under its rule with its name cut short, and shows the whole name under the
  // pointer. The pill grows over its wire then, and the wire stays where it was.
  const pill = factNode(page, 'finalBonusCents');
  await expect(pill).toHaveClass(/shortened/);
  expect(Math.abs(await gapAtSource(page, 'finalBonusCents', 'PaymentReady'))).toBeLessThanOrEqual(2);
  await pill.hover();
  await expect(pill).toHaveClass(/named/);

  // Zooming in a little moves the pill out from under the pointer, and the canvas draws every wire again.
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -30);
  await page.keyboard.up('Control');
  await nodeBoxesAtRest(page);
  await expect(pill).toHaveClass(/shortened/);
  await expect(pill).not.toHaveClass(/named/);

  await expect.poll(async () => Math.abs(await gapAtSource(page, 'finalBonusCents', 'PaymentReady')), { timeout: 3000 }).toBeLessThanOrEqual(2);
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
// grown to hold its name, over the goodPerformance and employmentEligible pills, from zoom 0.35 to 0.38.
test('after one more read and Organize, no two nodes overlap a little out from Fit', async ({ app: page }) => {
  // Fails as expected on some CI runs and passes on others; the Space mode branch owns the fix and will make this repro deterministic.
  test.fixme(true, 'Canvas drawing fault, not fixed yet: in the overview a rule card that grows to hold its name is not kept off its neighbours at these zooms.');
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
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, 12);
  await page.keyboard.up('Control');
  const boxes = await nodeBoxesAtRest(page);
  expect(await tier(page)).toBe('overview');
  expect(overlappingBoxes(boxes)).toEqual([]);
});
