// Light and Space mode: which one a first visit opens in, the top bar toggle
// and the choice it keeps, and the sky behind the canvas in Space mode, which
// twinkles while the window is looked at, otherwise draws only when the view
// changes, and never shows through what sits above it, the flashlight that
// lights the wire nearest the pointer there, and the wave of light that runs
// through the wires.
const { test, expect, ready, emptySpot, drag, atRest, centre, fit, ruleNode, showNode } = require('./editor-fixture.cjs');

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

test('the sky twinkles in Space mode a few times a second while the window is looked at, and stands still unfocused, hidden, under reduced motion, and in Light', async ({ page, editor }) => {
  const errors = await open(page, editor, 'dark');
  await expect(page.locator('.graph-sky')).toBeVisible();
  await expect.poll(() => litPixels(page)).toBeGreaterThan(100);
  // The sky stands still while the graph settles after load, which WebKit can put off for a few seconds.
  await atRest(page);
  const alive = () => page.evaluate(() => window.infergoSky.alive());
  /** How many times the sky is drawn while the page sits untouched for `ms`. */
  const drawnIn = async ms => {
    const start = await draws(page);
    await page.waitForTimeout(ms);
    return await draws(page) - start;
  };

  // Untouched, the sky is drawn about three times a second, never at the display's rate. Each time a few stars
  // change and the rest of the canvas is left as it was.
  expect(await alive()).toBe(true);
  const sky = page.locator('.graph-sky');
  await sky.evaluate(canvas => { window.skyBefore = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data; });
  const idle = await drawnIn(1000);
  expect(idle).toBeGreaterThan(0);
  expect(idle).toBeLessThan(6);
  const changed = await sky.evaluate(canvas => {
    const now = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
    let count = 0;
    for (let index = 3; index < now.length; index += 4) if (now[index] !== window.skyBefore[index]) count++;
    return count / (now.length / 4);
  });
  expect(changed).toBeGreaterThan(0);
  expect(changed).toBeLessThan(0.01);

  // A hidden tab draws nothing, and neither does a window that has lost the focus.
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  expect(await alive()).toBe(false);
  await page.evaluate(() => new Promise(requestAnimationFrame));
  expect(await drawnIn(400)).toBe(0);
  await page.evaluate(() => {
    delete document.hidden;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  expect(await alive()).toBe(true);
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  expect(await alive()).toBe(false);
  await page.evaluate(() => new Promise(requestAnimationFrame));
  // The rest of this test runs with the sky still, so each draw it counts is one the view asked for.
  const stillDraws = await draws(page);
  await page.waitForTimeout(400);
  expect(await draws(page)).toBe(stillDraws);

  // A pan draws it again, and moves the stars.
  const before = await page.locator('.graph-sky').evaluate(canvas => canvas.toDataURL());
  const from = await emptySpot(page);
  await drag(page, from, { x: from.x - 200, y: from.y + 120 });
  // The sky is drawn on the frame after the view changes.
  await expect.poll(() => draws(page)).toBeGreaterThan(stillDraws);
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

  // With the focus back, Light stays still, and so does Space for a user who asked for reduced motion.
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  expect(await alive()).toBe(false);
  await toggle(page).click();
  await expect.poll(() => theme(page)).toBe('space');
  expect(await alive()).toBe(false);
  await page.evaluate(() => new Promise(requestAnimationFrame));
  expect(await drawnIn(400)).toBe(0);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect.poll(alive).toBe(true);
  const still = await draws(page);
  await expect.poll(() => draws(page)).toBeGreaterThan(still);
  expect(errors).toEqual([]);
});

test('the sky stands still while a node is held, and twinkles again when it is let go and the graph has come to rest', async ({ page, editor }) => {
  const errors = await open(page, editor, 'dark');
  await fit(page);
  await atRest(page);
  const from = await centre(ruleNode(page, 'BaseBonus'));
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 40, from.y - 60, { steps: 4 });
  await page.evaluate(() => new Promise(requestAnimationFrame));
  const held = await draws(page);
  await page.waitForTimeout(500);
  expect(await draws(page)).toBe(held);
  await page.mouse.up();
  await atRest(page);
  await expect.poll(() => draws(page)).toBeGreaterThan(held);
  expect(errors).toEqual([]);
});

test('in Space mode nodes, floating controls, and the inspector are opaque over the sky', async ({ page, editor }) => {
  const errors = await open(page, editor, 'dark');
  // FinalBonus opens off screen, so it is brought into view before it is selected. It floats, and is never still,
  // which click() waits for: it is pressed where it is drawn.
  await showNode(page, 'rule:FinalBonus', 0.85);
  const name = await centre(ruleNode(page, 'FinalBonus').locator('.node-name'));
  await page.mouse.click(name.x, name.y);
  await expect(page.locator('#inspector')).toHaveAttribute('data-kind', 'rule');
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
test('in Space mode a drag keeps every node and its dust in compositor layers of their own and everything else over the sky in one', async ({ page, editor, browserName }) => {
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
  // A layer for each node, so one that moves is not painted again, two for the haze of dust under it (graph/dust.ts),
  // and beside those the document's own, the sky, the motes, the veil with the wires, and what lies over the nodes:
  // 15 to 18. Without the veil the wires split into more.
  const nodes = await page.locator('.graph-nodes .node').count();
  expect(nodes).toBeGreaterThan(60);
  expect(await page.locator('.dust-hazes canvas').count()).toBe(nodes);
  expect(layers.length).toBeGreaterThanOrEqual(3 * nodes);
  expect(layers.length).toBeLessThanOrEqual(3 * nodes + 20);
  await page.mouse.up();
});

test('in Space mode the pointer lights only the nearest wire within the flashlight, and nothing once it leaves the canvas or in Light', async ({ page, editor }) => {
  const errors = await open(page, editor, 'dark');
  await fit(page);
  await atRest(page);
  // The Overview looks settle 150 ms after the view rests; sampling before that lets them move the nodes under the spot.
  await page.waitForFunction(() => window.infergoCanvas.tier() !== 'overview'
    || !!document.querySelector('.graph-nodes .node-rule')?.style.getPropertyValue('--lines'));
  // A spot 11 to 16 px off a wire with the next wire 24 to 45 px away: both inside the 72 px disc.
  const spot = await page.evaluate(() => {
    const wires = [...document.querySelectorAll('.graph-wires:not(.graph-wires-top) [data-edge] .wire-line')].map(path => {
      const matrix = path.getScreenCTM(), length = path.getTotalLength(), points = [];
      for (let at = 0; at <= length; at += 4) { const p = path.getPointAtLength(at).matrixTransform(matrix); points.push({ x: p.x, y: p.y }); }
      return { key: path.parentElement.dataset.edge, points };
    });
    const distance = (p, wire) => Math.min(...wire.points.map(q => Math.hypot(p.x - q.x, p.y - q.y)));
    for (const wire of wires) for (const point of wire.points.filter((_, i) => i % 3 === 0)) {
      for (const dy of [-14, 14]) {
        const p = { x: point.x, y: point.y + dy };
        if (p.x < 200 || p.x > 1300 || p.y < 120 || p.y > 820) continue;
        if (document.elementFromPoint(p.x, p.y)?.closest('[data-node], .graph-toolbar, .graph-zoom, .graph-minimap')) continue;
        const own = distance(p, wire);
        const next = Math.min(...wires.filter(other => other !== wire).map(other => distance(p, other)));
        if (own >= 11 && own <= 16 && next >= 24 && next <= 45) return { x: p.x, y: p.y, key: wire.key };
      }
    }
  });
  expect(spot).toBeTruthy();
  const lit = () => page.evaluate(() => {
    const light = document.querySelector('.wire-flashlight.on');
    if (!light || getComputedStyle(light).display === 'none') return null;
    const d = light.querySelector('.flashlight-core').getAttribute('d');
    return [...document.querySelectorAll('.graph-wires:not(.graph-wires-top) [data-edge]')]
      .filter(wire => wire.querySelector('.wire-line').getAttribute('d') === d).map(wire => wire.dataset.edge);
  });
  await page.mouse.move(spot.x, spot.y);
  await expect.poll(lit).toEqual([spot.key]);
  // Purely a light: the wire is not hovered or opened by it.
  expect(await page.locator(`[data-edge="${spot.key}"].open`).count()).toBe(0);
  const away = await centre(page.locator('#topbar'));
  await page.mouse.move(away.x, away.y);
  await expect.poll(lit).toBe(null);
  await page.emulateMedia({ colorScheme: 'light' });
  await expect.poll(() => theme(page)).toBe('light');
  await page.mouse.move(spot.x, spot.y);
  await page.waitForTimeout(200);
  expect(await lit()).toBe(null);
  expect(errors).toEqual([]);
});

test('in Space mode a wave of light leaves the sources first and runs on through the wires, and stops under reduced motion and in Light', async ({ page, editor }) => {
  const errors = await open(page, editor, 'dark');
  const lit = () => page.evaluate(() => window.infergoCanvas.wave());
  // The nodes no wire comes into, and the node each wire leaves, from the wire keys (derive.ts, edgeKey).
  const { sources, from } = await page.evaluate(() => {
    const ends = key => {
      const [kind, rest] = key.split(/:(.*)/s);
      const [a, b] = rest.split('>');
      return kind === 'read' ? [`fact:${a}`, `rule:${b}`] : [`rule:${a}`, `fact:${b}`];
    };
    const keys = [...document.querySelectorAll('.graph-wires:not(.graph-wires-top) [data-edge]')].map(wire => wire.dataset.edge);
    const targets = new Set(keys.map(key => ends(key)[1]));
    return { sources: keys.map(key => ends(key)[0]).filter(node => !targets.has(node)), from: Object.fromEntries(keys.map(key => [key, ends(key)[0]])) };
  });
  // When each wire first lights, from the moment the wave first lights any, for four seconds.
  const first = await page.evaluate(() => new Promise(resolve => {
    const seen = {};
    let start;
    const sample = () => {
      const now = performance.now();
      for (const key of window.infergoCanvas.wave()) { start ??= now; seen[key] ??= now - start; }
      if (start !== undefined && now - start > 4000) resolve(seen); else requestAnimationFrame(sample);
    };
    sample();
  }));
  const leading = Object.keys(first).filter(key => first[key] === 0);
  expect(leading.length).toBeGreaterThan(0);
  for (const key of leading) expect(sources, `${key} lights first`).toContain(from[key]);
  const onward = Object.keys(first).filter(key => !sources.includes(from[key]));
  expect(onward.length, 'the wave runs on past the sources').toBeGreaterThan(0);
  for (const key of onward) expect(first[key], `${key} lights after the sources' wires`).toBeGreaterThan(0);

  // Under reduced motion the lights go out at once, mid-wave, and stay out; they come back with motion.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect.poll(lit).toEqual([]);
  await page.waitForTimeout(600);
  expect(await lit()).toEqual([]);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect.poll(async () => (await lit()).length).toBeGreaterThan(0);
  // In Light there is no wave.
  await page.emulateMedia({ colorScheme: 'light' });
  await expect.poll(() => theme(page)).toBe('light');
  await expect.poll(lit).toEqual([]);
  await page.waitForTimeout(600);
  expect(await lit()).toEqual([]);
  expect(errors).toEqual([]);
});

test('Settings turn the float and the wave off at once, keep the choice over a reload, and Reset brings back the defaults', async ({ page, editor }) => {
  const errors = await open(page, editor, 'dark');
  const float = () => page.evaluate(() => window.infergoCanvas.float());
  const lit = () => page.evaluate(() => window.infergoCanvas.wave());
  /** Animations running on the nodes: the smooth float's loops and eases. */
  const running = () => page.evaluate(() => [...document.querySelectorAll('.graph-nodes .node')].flatMap(node => node.getAnimations()).filter(animation => animation.playState === 'running').length);
  const button = page.locator('[data-action="settings"]');
  const panel = page.locator('#settings-popover');
  const segment = (setting, text) => panel.locator(`[data-setting="${setting}"] .segment`, { hasText: text });
  const waveSwitch = panel.locator('[data-setting="wave"]');

  expect(await float()).toMatchObject({ on: true, stepped: false });
  await expect.poll(async () => (await lit()).length).toBeGreaterThan(0);

  // The popover opens on the float's choice; the arrow keys move through the choices.
  await button.click();
  await expect(panel).toBeVisible();
  await expect(button).toHaveAttribute('aria-expanded', 'true');
  await expect(panel.locator('[data-setting="float"] input:checked')).toBeFocused();
  await expect(panel.locator('[data-setting="float"] input:checked')).toHaveValue('smooth');

  // Stepped: no animation runs, and a card moves only on the sky's beat, three times a second.
  await page.keyboard.press('ArrowLeft');
  await expect.poll(async () => (await float()).stepped).toBe(true);
  await expect.poll(running).toBe(0);
  const moves = await page.evaluate(() => new Promise(resolve => {
    const node = document.querySelector('.graph-nodes .node');
    const times = [];
    let last = node.style.translate;
    const start = performance.now();
    const sample = () => {
      const now = performance.now();
      if (node.style.translate !== last) { last = node.style.translate; times.push(now); }
      if (now - start < 2500) requestAnimationFrame(sample); else resolve(times);
    };
    sample();
  }));
  expect(moves.length).toBeGreaterThanOrEqual(4);
  expect(moves.length).toBeLessThanOrEqual(9);
  for (let i = 1; i < moves.length; i++) expect(moves[i] - moves[i - 1], 'a beat apart').toBeGreaterThan(250);

  // Off: the cards rest on their anchors at once, and so do their wires.
  await segment('float', 'Off').click();
  await expect.poll(float).toMatchObject({ on: false, offsets: {} });
  expect(await running()).toBe(0);
  // The wave goes out at once and stays out.
  await waveSwitch.click();
  await expect(waveSwitch).toHaveAttribute('aria-checked', 'false');
  await expect(panel.locator('[data-setting="waveRate"] input').first()).toBeDisabled();
  await expect.poll(lit).toEqual([]);
  await page.waitForTimeout(600);
  expect(await lit()).toEqual([]);

  // A reload keeps both, before the first wave would have started.
  await page.reload();
  await ready(page);
  expect(await float()).toMatchObject({ on: false });
  await page.waitForTimeout(2500);
  expect(await lit()).toEqual([]);
  await button.click();
  await expect(panel.locator('[data-setting="float"] input:checked')).toHaveValue('off');
  await expect(waveSwitch).toHaveAttribute('aria-checked', 'false');

  // Reset: everything is as it was, and nothing is kept.
  await panel.locator('[data-action="reset-effects"]').click();
  await expect.poll(float).toMatchObject({ on: true, stepped: false });
  await expect(waveSwitch).toHaveAttribute('aria-checked', 'true');
  await expect(panel.locator('[data-setting="float"] input:checked')).toHaveValue('smooth');
  await expect.poll(async () => (await lit()).length).toBeGreaterThan(0);
  expect(await page.evaluate(() => localStorage.getItem('infergo.effects'))).toBeNull();
  // Esc closes it and gives the focus back to its button.
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(button).toBeFocused();
  expect(errors).toEqual([]);
});
