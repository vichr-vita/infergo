// Corpo (light) and Space mode: which one a first visit opens in, the switch in
// the top bar, the choice it keeps, and the eclipse it plays, and the sky behind the canvas in Space mode, which
// twinkles while the window is looked at, otherwise draws only when the view
// changes, and never shows through what sits above it, the flashlight that
// lights the wire nearest the pointer there, and the wave of light that runs
// through the wires.
const { test, expect, ready, emptySpot, drag, atRest, centre, fit, ruleNode, showNode, expectFits } = require('./editor-fixture.cjs');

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

/** The mode by everything that says it: the page, the switch, its tooltip, and what a reload will open in. */
const mode = page => page.evaluate(() => {
  const button = document.querySelector('[data-action="theme"]');
  return { theme: document.documentElement.dataset.theme, pressed: button.getAttribute('aria-pressed'), tip: button.dataset.tip, kept: localStorage.getItem('infergo.theme') };
});
const corpo = { theme: 'light', pressed: 'false', tip: 'Corpo mode. Press for Space mode', kept: 'light' };
const space = { theme: 'space', pressed: 'true', tip: 'Space mode. Press for Corpo mode', kept: 'space' };

/** What the eclipse leaves on the page while it runs: the shade over it, and the picture of the old mode. Both are gone at rest. */
const leftovers = page => page.evaluate(() => ({
  shade: document.querySelectorAll('.eclipse-shade').length,
  pictures: document.getAnimations().filter(animation => animation.effect.pseudoElement?.includes('view-transition')).length,
  style: document.documentElement.style.length,
}));
const clean = { shade: 0, pictures: 0, style: 0 };

/** Waits for the eclipse to be over. Its clock slows down where frames take over 100 ms, as without a graphics card on a busy computer. */
const landed = page => expect.poll(() => leftovers(page), { timeout: 30_000 }).toEqual(clean);

/** Waits until both modes show at once: the picture of the old one lies over the new one. */
const lightChanging = page => expect.poll(async () => (await leftovers(page)).pictures).toBe(1);

/** The switch as it is drawn, to tell whether two moments look the same. Its size aside, it is drawn the same for the same moment. */
const drawing = page => toggle(page).locator('svg').evaluate(svg => svg.outerHTML);

/** The mean brightness, 0 to 255, of a box around each of `points`, as painted. The box reaches `reach` pixels from the point, 6 unless it says otherwise. */
async function brightness(page, points) {
  const shot = (await page.screenshot()).toString('base64');
  return page.evaluate(async ([data, at]) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width; canvas.height = image.height;
    const context = canvas.getContext('2d');
    context.drawImage(image, 0, 0);
    return at.map(({ x, y, reach = 6 }) => {
      const { data: pixels } = context.getImageData(x - reach, y - reach, 2 * reach, 2 * reach);
      return pixels.reduce((sum, value, index) => (index % 4 === 3 ? sum : sum + value), 0) / (pixels.length / 4 * 3);
    });
  }, [shot, points]);
}

test('a press picks the mode at once, names it, and keeps it, and the page follows; the keyboard presses it too', async ({ page, editor }) => {
  const errors = await open(page, editor, 'light');
  expect(await mode(page)).toEqual({ ...corpo, kept: null });
  const button = toggle(page);
  await expect(button).toHaveAccessibleName('Space mode');
  const resting = await drawing(page);

  await button.focus();
  await page.keyboard.press('Enter');
  // The pick is made on the press; the page is still in the old mode.
  expect(await mode(page)).toEqual({ ...space, theme: 'light' });
  await landed(page);
  expect(await mode(page)).toEqual(space);
  await expect(button).toBeFocused();
  expect(await drawing(page)).not.toBe(resting);

  await page.keyboard.press('Space');
  expect(await mode(page)).toEqual({ ...corpo, theme: 'space' });
  // A reload in mid-flight opens in the mode that was picked, at rest.
  await lightChanging(page);
  await page.reload();
  await ready(page);
  expect(await mode(page)).toEqual(corpo);
  expect(await leftovers(page)).toEqual(clean);
  expect(await drawing(page)).toBe(resting);

  // The tooltip shows the mode's name.
  await button.hover();
  await expect(page.locator('.tooltip')).toHaveText('Corpo mode. Press for Space mode');
  expect(errors).toEqual([]);
});

test('darkness closes in on the switch from the far corners, and light opens out from it', async ({ page, editor }) => {
  // A clock that stands still at the moments looked at. It runs the page's frames; the browser's own work goes on.
  await page.clock.install();
  const errors = await open(page, editor, 'light');
  await atRest(page);
  const box = await toggle(page).boundingBox();
  // Three places with nothing on them, from near the switch to the far corner.
  const spots = [{ x: Math.round(box.x + box.width / 2), y: 70 }, { x: 1010, y: 700 }, { x: 20, y: 640 }];
  await page.clock.pauseAt(await page.evaluate(() => Date.now()) + 100);

  await toggle(page).evaluate(button => button.click());
  await page.clock.runFor(700);
  await lightChanging(page);
  const [, , cornerBefore] = await brightness(page, spots);
  expect(cornerBefore).toBeGreaterThan(245);
  await page.clock.runFor(650);
  const [near, middle, corner] = await brightness(page, spots);
  expect(near).toBeGreaterThan(middle + 15);
  expect(middle).toBeGreaterThan(corner + 15);
  await page.clock.runFor(600);
  for (const value of await brightness(page, spots)) expect(value).toBeLessThan(20);
  await page.clock.runFor(3500);
  await landed(page);
  expect(await theme(page)).toBe('space');

  await toggle(page).evaluate(button => button.click());
  await page.clock.runFor(2650);
  await lightChanging(page);
  await page.clock.runFor(700);
  const [nearBack, middleBack, cornerBack] = await brightness(page, spots);
  expect(nearBack).toBeGreaterThan(middleBack + 15);
  expect(middleBack).toBeGreaterThan(cornerBack + 15);
  await page.clock.runFor(3000);
  await landed(page);
  expect(await mode(page)).toEqual(corpo);
  expect(errors).toEqual([]);
});

/**
 * How much the switch's track may differ from the bar beside it in the same light: by day it is #f4f3f2 on #fff, and by
 * night #0e0d0c on #111, which the shade dims at totality. The rest is rounding.
 */
const ownColour = 12, rounding = 3;

/** The end of the switch's track that the thumb and the outline icon leave free, and the bar right beside it. */
const trackAndBar = page => toggle(page).evaluate(button => {
  const track = button.getBoundingClientRect(), thumb = button.querySelector('.eclipse-shadow').getBoundingClientRect();
  const y = Math.round(track.y + track.height / 2), free = thumb.x + thumb.width / 2 < track.x + track.width / 2 ? 'right' : 'left';
  return free === 'right'
    ? [{ x: Math.floor(track.right) - 5, y, reach: 2 }, { x: Math.ceil(track.right) + 1, y, reach: 1 }]
    : [{ x: Math.ceil(track.left) + 5, y, reach: 2 }, { x: Math.floor(track.left) - 1, y, reach: 1 }];
});

/** Expects the switch to be lit as the page is, given how bright its track and the bar beside it are. */
const expectSameLight = (when, track, bar) => expect(Math.abs(track - bar), `${when}: the switch's track is ${track.toFixed(0)}, the bar beside it ${bar.toFixed(0)}`).toBeLessThanOrEqual(ownColour + rounding);

/**
 * Presses the switch on a paused clock and stops `ms` later, with both modes on the page. Returns `agree`, which
 * runs the clock on by each of `steps` and expects the switch to be lit as the page is.
 */
async function pausedEclipse(page, ms) {
  const picture = async run => { await page.clock.runFor(run); await lightChanging(page); await page.waitForTimeout(150); };
  const start = await theme(page) === 'light' ? 700 : 2650;
  await toggle(page).evaluate(button => button.click());
  await picture(start);
  await page.clock.runFor(ms - start);
  const agree = async (what, ...steps) => {
    for (const step of steps) {
      await page.clock.runFor(step);
      const [track, bar] = await brightness(page, await trackAndBar(page));
      expectSameLight(`${what}, ${step} ms on`, track, bar);
    }
  };
  return { agree, picture };
}

/** Opens the editor in `scheme` with nothing moving, on a clock that stands still. */
async function openPaused(page, editor, scheme) {
  await page.clock.install();
  const errors = await open(page, editor, scheme);
  await atRest(page);
  await page.mouse.move(700, 600);
  await page.clock.pauseAt(await page.evaluate(() => Date.now()) + 1000);
  return errors;
}

/** Runs the paused clock to the end of the eclipse. */
async function finish(page) {
  await page.clock.runFor(5000);
  await landed(page);
}

for (const [from, to, ms] of [['light', 'space', 1200], ['space', 'light', 3100]]) {
  test(`the switch is as light as the page around it when the author cuts the change to ${to} short, and turns it round`, async ({ page, editor }) => {
    const errors = await openPaused(page, editor, from === 'light' ? 'light' : 'dark');
    // The author moves the canvas half-way through the change, so the picture fades and the page is in the new mode early.
    const { agree, picture } = await pausedEclipse(page, ms);
    await agree('before the wheel', 1);
    await page.mouse.wheel(0, 1);
    await agree('after the wheel', 60, 60, 60, 120);
    // Turned round now, the page needs a second picture, of the mode it is in.
    await toggle(page).evaluate(button => button.click());
    await picture(20);
    await agree('turned round', 40, 60, 60, 200);
    await finish(page);
    expect(await theme(page)).toBe(from);
    expect(errors).toEqual([]);
  });

  test(`the switch is as light as the page around it when a resize ends the change to ${to}`, async ({ page, editor }) => {
    const errors = await openPaused(page, editor, from === 'light' ? 'light' : 'dark');
    const { agree } = await pausedEclipse(page, ms);
    // The browser itself drops the picture of a page that changes size. The switch follows in the same frame, so already while the clock stands still.
    await page.setViewportSize({ width: 1440, height: 880 });
    await expect.poll(() => page.evaluate(() => innerHeight)).toBe(880);
    await expect.poll(async () => (await leftovers(page)).pictures).toBe(0);
    await agree('resized', 0, 40, 200, 300);
    await finish(page);
    expect(await theme(page)).toBe(to);
    expect(errors).toEqual([]);
  });
}

/** Things an author does to the page that put the picture of it out of date. The pointer is over an empty spot, `x`, `y`. */
const act = {
  wheel: page => page.mouse.wheel(0, 20),
  key: page => page.keyboard.press('ArrowDown'),
  click: (page, { x, y }) => page.mouse.click(x, y),
  drag: async (page, { x, y }) => { await page.mouse.down(); await page.mouse.move(x + 12, y + 4); await page.mouse.up(); },
  resize: async page => {
    const { width, height } = page.viewportSize();
    await page.setViewportSize({ width, height: height - 20 });
    await expect.poll(() => page.evaluate(() => innerHeight)).toBe(height - 20);
  },
};

/**
 * Opens the editor in mode `from` on a paused clock and watches the light. While the clock runs and is looked at, the page
 * may only get nearer to the mode picked last, and the switch is always lit as the page is, until the eclipse has landed.
 */
async function watchLight(page, editor, from) {
  // Only the light matters here: a small window without the effects of Space mode, which are slow to draw without a graphics card.
  await page.setViewportSize({ width: 800, height: 500 });
  await page.addInitScript(() => localStorage.setItem('infergo.effects', JSON.stringify({ float: 'off', wave: false, twinkle: false, dust: false })));
  const errors = await openPaused(page, editor, from === 'light' ? 'light' : 'dark');
  await page.evaluate(() => {
    const start = document.startViewTransition.bind(document);
    document.startViewTransition = change => {
      window.taking = true;
      const transition = start(change), taken = () => { window.taking = false; };
      transition.ready.then(taken, taken);
      return transition;
    };
  });
  const box = await toggle(page).boundingBox(), empty = await emptySpot(page);
  await page.mouse.move(empty.x, empty.y);
  // The top bar at the switch and the page's far corner, the first and the last to change.
  const spots = [{ x: Math.round(box.x + box.width / 2), y: 1, reach: 1 }, { x: 14, y: 390 }];
  let target = from, nearest = [255, 255], ms = 0;
  const look = async () => {
    const [track, bar, ...values] = await brightness(page, [...await trackAndBar(page), ...spots]);
    const when = `${ms} ms after the first press, on the way to ${target}`;
    expectSameLight(when, track, bar);
    const away = values.map(value => (target === 'light' ? 255 - value : value));
    // It may go on a little the old way while the clock turns round. A swing is most of the 255.
    away.forEach((value, index) => expect(value, `${when}: ${index ? 'the far corner' : 'near the switch'} is ${value.toFixed(0)} from it, and was ${nearest[index].toFixed(0)}`).toBeLessThan(nearest[index] + 45));
    nearest = nearest.map((value, index) => Math.min(value, away[index]));
  };
  /** Runs the clock on by `step`, and gives the browser the time to take a picture when the page asks for one. */
  const tick = async step => {
    await page.clock.runFor(step);
    ms += step;
    await page.waitForFunction(() => !window.taking);
  };
  return {
    act: what => act[what](page, empty),
    press: async () => {
      if (!(await leftovers(page)).shade) ms = 0;
      await toggle(page).evaluate(button => button.click());
      target = target === 'light' ? 'space' : 'light';
      nearest = [255, 255];
      await look();
    },
    look,
    /** Runs the clock to `until` ms after the first press, without a look at what every eclipse shows. */
    skip: async until => { while (ms < until) await tick(Math.min(200, until - ms)); },
    watch: async run => { for (let left = run; left > 0; left -= 100) { await tick(Math.min(100, left)); await look(); } },
    /** Watches until the eclipse has landed, and once more at rest. */
    land: async () => {
      do { await tick(100); await look(); } while ((await leftovers(page)).shade);
      expect(await theme(page)).toBe(target);
      expect(errors).toEqual([]);
    },
  };
}

for (const from of ['light', 'space']) {
  // The light changes from 733 ms to 2 s after the press to Space mode, and from 2.6 s to 4.1 s after the one to Corpo mode.
  const [early, middle, late] = from === 'light' ? [800, 1150, 2300] : [2750, 3100, 4200];
  for (const [when, ms] of [['as the light starts to change', early], ['half-way through the light', middle], ['when the light has changed', late]]) {
    test(`from ${from}, turned round ${when}, the page goes straight to the mode picked last and the switch with it`, async ({ page, editor }) => {
      test.setTimeout(120_000);
      const light = await watchLight(page, editor, from);
      // An odd number of turns ends where it began, so the last run is the one that does not.
      for (const turns of [1, 3, 2]) {
        await light.press();
        await light.skip(ms - 100);
        await light.watch(100);
        for (let turn = 1; turn <= turns; turn++) {
          await light.press();
          if (turn < turns) await light.watch(300);
        }
        await light.land();
      }
    });
  }

  for (const [what, ...steps] of [
    ['turned round, then a scroll', [middle, 'press'], [250, 'wheel']],
    ['turned round late, then a drag when the light is back', [late, 'press'], [from === 'light' ? 1700 : 1800, 'drag']],
    ['turned round, then a resize', [middle, 'press'], [250, 'resize']],
    ['a click, then turned round while the picture fades', [middle, 'click'], [100, 'press']],
    ['turned round three times with a scroll between, then a key', [middle, 'press'], [200, 'wheel'], [100, 'press'], [300, 'press'], [200, 'key']],
  ]) {
    test(`from ${from}, the page goes straight to the mode picked last and the switch with it: ${what}`, async ({ page, editor }) => {
      const light = await watchLight(page, editor, from);
      await light.press();
      await light.skip(steps[0][0]);
      for (const [index, [ms, what]] of steps.entries()) {
        if (index) await light.watch(ms);
        if (what === 'press') await light.press();
        else await light.act(what);
      }
      await light.land();
    });
  }
}

test('a second press counts while the browser takes the picture for the first', async ({ page, editor }) => {
  // The browser holds the page still meanwhile and sends the switch no pointer events. Here it takes 400 ms, as it can on a busy computer.
  await page.addInitScript(() => {
    const start = Document.prototype.startViewTransition;
    Document.prototype.startViewTransition = function (change) {
      return start.call(this, async () => { change(); window.taking = true; await new Promise(done => { setTimeout(done, 400); }); window.taking = false; });
    };
  });
  const errors = await open(page, editor, 'light');
  await toggle(page).click();
  const box = await toggle(page).boundingBox();
  await page.waitForFunction(() => window.taking, null, { polling: 10 });
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect.poll(() => mode(page).then(({ kept }) => kept)).toBe('light');
  // The switch has the focus, as after any click on it, so the keyboard goes on from there.
  await expect(toggle(page)).toBeFocused();
  await landed(page);
  expect(await mode(page)).toEqual(corpo);
  await page.keyboard.press('Enter');
  expect(await mode(page)).toMatchObject({ pressed: 'true', kept: 'space' });
  expect(errors).toEqual([]);
});

test('a modifier key alone does not cut the change of light short', async ({ page, editor }) => {
  await openPaused(page, editor, 'light');
  await pausedEclipse(page, 1000);
  for (const key of ['Shift', 'Control', 'Alt', 'Meta']) await page.keyboard.press(key);
  await page.clock.runFor(350);
  // Still one gradient, from the switch to the far corner.
  const box = await toggle(page).boundingBox();
  const [near, corner] = await brightness(page, [{ x: Math.round(box.x + box.width / 2), y: 70 }, { x: 20, y: 640 }]);
  expect(near).toBeGreaterThan(corner + 40);
});

test('a menu lies over the switch and takes the clicks there, at rest and while the light changes', async ({ page, editor }) => {
  await page.setViewportSize({ width: 667, height: 375 });
  const errors = await open(page, editor, 'light');
  await atRest(page);
  await showNode(page, 'rule:BaseBonus');
  const box = await toggle(page).boundingBox();
  const middle = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const name = ruleNode(page, 'BaseBonus').locator('.node-name');
  const menu = page.locator('.menu');
  /** Pans the rule to where its menu has room only upwards and to the left, over the switch, with nothing selected. */
  const place = async () => {
    await page.keyboard.press('Escape');
    await expect(page.locator('#inspector')).toBeHidden();
    const from = await centre(name), empty = await emptySpot(page);
    await drag(page, empty, { x: empty.x + middle.x + 55 - from.x, y: empty.y + 215 - from.y });
  };
  const onTop = () => page.evaluate(({ x, y }) => { const hit = document.elementFromPoint(x, y); return hit?.closest('.menu') ? 'menu' : hit?.closest('button')?.dataset.action; }, middle);

  const openMenu = async () => {
    const at = await centre(name);
    await page.mouse.click(at.x, at.y, { button: 'right' });
    await expect(menu).toBeVisible();
    const over = await menu.boundingBox();
    expect(over.x < middle.x && over.x + over.width > middle.x && over.y < middle.y, 'the menu reaches over the switch').toBe(true);
  };
  await place();
  await openMenu();
  expect(await onTop()).toBe('menu');
  await page.keyboard.press('Escape');

  for (const to of ['space', 'light']) {
    await place();
    expect(await onTop()).toBe('theme');
    await toggle(page).click();
    await lightChanging(page);
    await openMenu();
    expect(await onTop()).toBe('menu');
    // A click where the two overlap is the menu's.
    const pressed = await toggle(page).getAttribute('aria-pressed');
    await page.mouse.move(middle.x, middle.y);
    await page.mouse.down();
    await page.mouse.up();
    expect(await toggle(page).getAttribute('aria-pressed')).toBe(pressed);
    if (await menu.isVisible()) await page.keyboard.press('Escape');
    await landed(page);
    expect(await theme(page)).toBe(to);
  }
  expect(errors).toEqual([]);
});

test('a press in mid-flight turns the eclipse round from where it is, and rapid presses end in the mode picked last', async ({ page, editor }) => {
  const errors = await open(page, editor, 'light');
  const resting = await drawing(page);
  // Where the thumb is on every frame until the eclipse is over.
  await page.evaluate(() => {
    window.thumbs = [];
    const thumb = document.querySelector('.eclipse-shadow').parentElement;
    const watch = () => { window.thumbs.push(thumb.transform.baseVal.getItem(0).matrix.e); window.watching = requestAnimationFrame(watch); };
    watch();
  });
  await toggle(page).click();
  await lightChanging(page);
  await page.waitForTimeout(500);
  await toggle(page).click();
  expect(await mode(page)).toMatchObject({ pressed: 'false', kept: 'light' });
  await landed(page);
  expect(await mode(page)).toEqual(corpo);
  expect(await drawing(page)).toBe(resting);
  const thumbs = await page.evaluate(() => { cancelAnimationFrame(window.watching); return window.thumbs; });
  const furthest = Math.max(...thumbs);
  // Out part of the way and back: it never got to the moon's end, and moved by small steps, the longest a frame that took 100 ms or more.
  expect(furthest).toBeGreaterThan(65);
  expect(furthest).toBeLessThan(170);
  for (let index = 1; index < thumbs.length; index++) expect(Math.abs(thumbs[index] - thumbs[index - 1])).toBeLessThan(6);

  for (let press = 0; press < 5; press++) { await toggle(page).click(); await page.waitForTimeout(press * 90); }
  expect(await mode(page)).toMatchObject({ pressed: 'true', kept: 'space' });
  await landed(page);
  expect(await mode(page)).toEqual(space);

  // Turned round on the way back too, once light has begun to open.
  await toggle(page).click();
  await lightChanging(page);
  await toggle(page).click();
  await landed(page);
  expect(await mode(page)).toEqual(space);
  expect(errors).toEqual([]);
});

test('the canvas and the fields work while the light changes, and the graph keeps its state', async ({ page, editor }) => {
  const errors = await open(page, editor, 'light');
  await atRest(page);
  const transform = () => page.evaluate(() => window.infergoCanvas.transform());
  const positions = () => page.evaluate(() => window.infergoCanvas.positions());
  const [view, places] = [await transform(), await positions()];
  const spot = await emptySpot(page);
  const rule = await centre(ruleNode(page, 'BaseBonus').locator('.node-name'));

  // The eclipse alone changes nothing on the canvas.
  await toggle(page).click();
  await lightChanging(page);
  expect(await transform()).toEqual(view);
  expect(await positions()).toEqual(places);

  // With both modes on the page, a node lights under the pointer and is selected, and a drag pans.
  await page.mouse.move(rule.x, rule.y);
  expect(await ruleNode(page, 'BaseBonus').evaluate(node => node.matches(':hover'))).toBe(true);
  await page.mouse.click(rule.x, rule.y);
  await expect(page.locator('#inspector')).toHaveAttribute('data-kind', 'rule');
  await drag(page, spot, { x: spot.x - 90, y: spot.y - 60 });
  const panned = await transform();
  expect(panned.x - view.x).toBeCloseTo(-90, 0);
  expect(panned.y - view.y).toBeCloseTo(-60, 0);
  await landed(page);
  expect(await transform()).toEqual(panned);
  expect(await positions()).toEqual(places);
  expect(await mode(page)).toEqual(space);

  // Typing, on the way back.
  await toggle(page).click();
  await lightChanging(page);
  await page.keyboard.press('/');
  await page.keyboard.type('bonus');
  await expect(page.locator('#find')).toHaveValue('bonus');
  await landed(page);
  await expect(page.locator('#find')).toHaveValue('bonus');
  expect(await mode(page)).toEqual(corpo);
  expect(errors).toEqual([]);
});

test('a resize, a hidden tab, and reduced motion in mid-flight all leave the page whole in the mode picked', async ({ page, editor }) => {
  const errors = await open(page, editor, 'light');
  await toggle(page).click();
  await lightChanging(page);
  await page.setViewportSize({ width: 1100, height: 700 });
  await landed(page);
  expect(await mode(page)).toEqual(space);

  // The system's own mode changes nothing once one is picked.
  await toggle(page).click();
  await page.emulateMedia({ colorScheme: 'dark' });
  await lightChanging(page);
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    document.dispatchEvent(new Event('visibilitychange'));
    delete document.hidden;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  // Ended at once, not when the eclipse would have been over.
  expect(await mode(page)).toEqual(corpo);
  expect(await leftovers(page)).toEqual(clean);

  await toggle(page).click();
  await lightChanging(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect.poll(() => leftovers(page), { timeout: 1000 }).toEqual(clean);
  expect(await mode(page)).toEqual(space);
  // From now on a press changes the mode at once.
  await toggle(page).click();
  expect(await mode(page)).toEqual(corpo);
  expect(await leftovers(page)).toEqual(clean);
  expect(errors).toEqual([]);
});

test('without the View Transitions API the mode changes at once', async ({ page, editor }) => {
  await page.addInitScript(() => { delete Document.prototype.startViewTransition; });
  const errors = await open(page, editor, 'light');
  await toggle(page).click();
  expect(await mode(page)).toEqual(space);
  expect(await leftovers(page)).toEqual(clean);
  expect(errors).toEqual([]);
});

test('the top bar fits narrow windows with the switch in it, with Find open and closed', async ({ page, editor }) => {
  await open(page, editor, 'light');
  for (const width of [320, 360, 390, 480, 481, 720]) {
    await page.setViewportSize({ width, height: 700 });
    for (const finding of [false, true]) {
      if (finding) await page.locator('[data-action="find"]').click();
      await expect(page.locator('#find')).toBeVisible({ visible: finding });
      await expectFits(page);
      const { overlap, outside, control, find } = await page.evaluate(() => {
        const box = selector => document.querySelector(selector).getBoundingClientRect();
        const parts = [...document.querySelectorAll('.topbar button, .topbar .field')].map(part => part.getBoundingClientRect()).filter(part => part.width);
        const ends = parts.map(part => part.right), starts = parts.map(part => part.left);
        return { overlap: Math.max(...parts.slice(1).map((_, index) => ends[index] - starts[index + 1])), outside: parts.filter(part => part.left < 0 || part.right > innerWidth).length, control: box('[data-action="theme"]').toJSON(), find: box('#find').width };
      });
      expect(outside, `controls outside the window at ${width}`).toBe(0);
      expect(overlap, `controls over each other at ${width}`).toBeLessThanOrEqual(0);
      expect(control.width / control.height).toBeCloseTo(2.32, 1);
      if (finding) expect(find, `the Find field at ${width}`).toBeGreaterThan(80);
      // The press reaches a finger's width above and below, whatever the size of the switch.
      const hit = y => page.evaluate(([x, at]) => !!document.elementFromPoint(x, at)?.closest('[data-action="theme"]'), [control.x + control.width / 2, y]);
      expect([await hit(control.y + control.height / 2 - 21), await hit(control.y + control.height / 2 + 20)]).toEqual([true, true]);
      if (finding) await page.keyboard.press('Escape');
    }
  }
});

test('the sky twinkles in Space mode a few times a second while the window is looked at, and stands still unfocused, hidden, under reduced motion, and in Corpo', async ({ page, editor }) => {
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

  // In Corpo mode the sky is hidden and a pan does not draw it. With reduced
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

  // With the focus back, Corpo stays still, and so does Space for a user who asked for reduced motion.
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

test('in Space mode the pointer lights only the nearest wire within the flashlight, and nothing once it leaves the canvas or in Corpo', async ({ page, editor }) => {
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

test('in Space mode a wave of light leaves the sources first and runs on through the wires, and stops under reduced motion and in Corpo', async ({ page, editor }) => {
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
  // In Corpo there is no wave.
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
