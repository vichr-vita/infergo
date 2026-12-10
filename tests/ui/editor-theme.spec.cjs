// Light and Space mode: which one a first visit opens in, the top bar toggle
// and the choice it keeps, and the sky behind the canvas in Space mode, which
// draws only when the view changes and never shows through what sits above it.
const { test, expect, ready, select, emptySpot, drag, atRest, centre, fit, ruleNode } = require('./editor-fixture.cjs');

test.describe.configure({ timeout: 60_000 });

const theme = page => page.evaluate(() => document.documentElement.dataset.theme);
const toggle = page => page.locator('[data-action="theme"]');
const draws = page => page.evaluate(() => window.infergoSky.draws());

/** How many pixels of the sky canvas are not transparent. */
const litPixels = page => page.locator('.graph-sky').evaluate(canvas => {
  const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
  let lit = 0;
  for (let i = 3; i < data.length; i += 4) if (data[i] > 0) lit++;
  return lit;
});

/** Opens the editor with the system in `scheme`, failing on any page error. */
async function open(page, editor, scheme) {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.emulateMedia({ colorScheme: scheme });
  await page.goto(editor.url);
  await ready(page);
  return errors;
}

test('a first visit follows the system until the toggle picks a mode, which a reload keeps', async ({ page, editor }) => {
  const errors = await open(page, editor, 'dark');
  expect(await theme(page)).toBe('space');
  await expect(toggle(page)).toHaveAttribute('aria-pressed', 'true');

  // Nothing picked yet, so a change of the system's mode is followed.
  await page.emulateMedia({ colorScheme: 'light' });
  await expect.poll(() => theme(page)).toBe('light');
  await expect(toggle(page)).toHaveAttribute('aria-pressed', 'false');

  // Each change of mode is announced on document.
  await page.evaluate(() => {
    window.themeEvents = [];
    document.addEventListener('infergo:theme', event => window.themeEvents.push(event.detail.theme));
  });
  await toggle(page).click();
  await expect.poll(() => theme(page)).toBe('space');
  await expect(toggle(page)).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate(() => window.themeEvents)).toEqual(['space']);

  // The pick outlasts a reload and wins over the system's mode.
  await page.reload();
  await ready(page);
  expect(await theme(page)).toBe('space');
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.emulateMedia({ colorScheme: 'light' });
  expect(await theme(page)).toBe('space');
  expect(errors).toEqual([]);
});

test('the sky shows stars in Space mode, nothing in Light mode, and draws only when the view changes', async ({ page, editor }) => {
  const errors = await open(page, editor, 'dark');
  await expect(page.locator('.graph-sky')).toBeVisible();
  await expect.poll(() => litPixels(page)).toBeGreaterThan(100);

  // At rest the sky is not drawn again.
  const atRest = await draws(page);
  await page.waitForTimeout(1000);
  expect(await draws(page)).toBe(atRest);

  // A pan draws it again, and moves the stars.
  const before = await page.locator('.graph-sky').evaluate(canvas => canvas.toDataURL());
  const from = await emptySpot(page);
  await drag(page, from, { x: from.x - 200, y: from.y + 120 });
  // The sky is drawn on the frame after the view changes.
  await expect.poll(() => draws(page)).toBeGreaterThan(atRest);
  expect(await page.locator('.graph-sky').evaluate(canvas => canvas.toDataURL())).not.toBe(before);

  // However many times the view changes within a frame, the sky is drawn once.
  const burst = await page.locator('.graph-viewport').evaluate(async viewport => {
    const start = window.infergoSky.draws();
    for (let step = 0; step < 30; step++) viewport.dispatchEvent(new WheelEvent('wheel', { deltaX: 3, deltaY: 2, clientX: 700, clientY: 450, bubbles: true, cancelable: true }));
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    return window.infergoSky.draws() - start;
  });
  expect(burst).toBe(1);

  // In Light mode the sky is hidden and a pan does not draw it. With reduced
  // motion the switch is instant, so the canvas takes the pan at once.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await toggle(page).click();
  await expect.poll(() => theme(page)).toBe('light');
  await expect(page.locator('.graph-sky')).toBeHidden();
  const inLight = await draws(page);
  const again = await emptySpot(page);
  await drag(page, again, { x: again.x + 150, y: again.y - 80 });
  await page.evaluate(() => new Promise(requestAnimationFrame));
  expect(await draws(page)).toBe(inLight);
  expect(errors).toEqual([]);
});

test('in Space mode nodes, floating controls, and the inspector are opaque over the sky', async ({ page, editor }) => {
  const errors = await open(page, editor, 'dark');
  await select(page, 'rule:FinalBonus');
  await expect(page.locator('#inspector')).toBeVisible();
  const translucent = await page.evaluate(() => {
    const alpha = colour => {
      // Computed colours read as rgb(), rgba(), or color(srgb r g b / a).
      const slash = colour.match(/\/\s*([\d.]+)(%?)\s*\)$/);
      if (slash) return Number(slash[1]) / (slash[2] ? 100 : 1);
      const rgba = colour.match(/^rgba\([^,]+,[^,]+,[^,]+,\s*([\d.]+)\)$/);
      return rgba ? Number(rgba[1]) : colour === 'transparent' ? 0 : 1;
    };
    const surfaces = [...document.querySelectorAll('[data-node], .graph-toolbar, .graph-zoom, .graph-minimap:not([hidden]), #inspector, #topbar')];
    return surfaces
      .map(element => ({ name: element.dataset.node || element.id || element.className, background: getComputedStyle(element).backgroundColor }))
      .filter(({ background }) => alpha(background) < 1);
  });
  expect(translucent).toEqual([]);
  expect(errors).toEqual([]);
});

// The sky canvas is a compositor layer, so what paints over it is layered too. The veil (graph/space.css) keeps that
// to one layer; without it Chromium makes about a dozen that change with every frame of a drag, at twice the cost.
test('in Space mode a drag keeps everything over the sky in one compositor layer', async ({ page, editor, browserName }) => {
  test.skip(browserName !== 'chromium', 'the layer tree is read through the Chromium DevTools protocol');
  await open(page, editor, 'dark');
  // At Fit the whole graph is over the sky, which is where the layers multiply.
  await fit(page);
  await atRest(page);
  const client = await page.context().newCDPSession(page);
  let layers = [];
  client.on('LayerTree.layerTreeDidChange', event => { if (event.layers) layers = event.layers; });
  await client.send('LayerTree.enable');
  const from = await centre(ruleNode(page, 'EmploymentEligible'));
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let move = 1; move <= 20; move++) {
    await page.mouse.move(from.x + move * 2, from.y + move * 1.2);
    await page.evaluate(() => new Promise(requestAnimationFrame));
  }
  await atRest(page);
  // The document's own five, the sky, and the veil with all that lies over it: 7, against 16 without the veil.
  expect(layers.length).toBeGreaterThan(0);
  expect(layers.length).toBeLessThanOrEqual(8);
  await page.mouse.up();
});
