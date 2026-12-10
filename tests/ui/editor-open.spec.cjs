// Start-up and security: the page that infergen edit serves for a copy of the
// bonus ruleset, what opening it does and does not write, and who may talk to
// its API.
const { request } = require('@playwright/test');
const { test, expect, ready, startEditor, bonusRules, bonusNodes, node, fit } = require('./editor-fixture.cjs');

test.describe.configure({ timeout: 60_000 });

test('the page opens with every rule and fact as a node of the right kind', async ({ app: page }) => {
  await expect(page.locator('[data-node^="rule:"]')).toHaveCount(bonusRules);
  await expect(page.locator('[data-node]')).toHaveCount(bonusNodes);
  await expect(page.locator('[data-node^="fact:"][data-kind="input"]')).toHaveCount(14);
  await expect(page.locator('[data-node^="fact:"][data-kind="derived"]')).toHaveCount(21);
  await expect(page.locator('[data-node^="fact:"][data-kind="output"]')).toHaveCount(5);
  await expect(node(page, 'fact:employeeID')).toHaveAttribute('data-kind', 'input');
  await expect(node(page, 'fact:cappedBonusCents')).toHaveAttribute('data-kind', 'derived');
  await expect(node(page, 'fact:finalBonusCents')).toHaveAttribute('data-kind', 'output');
  await expect(node(page, 'rule:FinalBonus')).toHaveAttribute('data-rule', 'FinalBonus');

  // A rule is wired to the facts it reads and produces.
  await expect(page.locator('[data-edge="read:cappedBonusCents>FinalBonus"]')).toHaveCount(1);
  await expect(page.locator('[data-edge="produce:FinalBonus>finalBonusCents"]')).toHaveCount(1);

  await expect(page.locator('#package')).toHaveText('bonus');
  await expect(page.locator('#files [data-file]')).toHaveText(['bonus.go', 'facts.go']);
  await expect(page.locator('#evaluator')).toHaveAttribute('data-state', 'current');
  await expect(page.locator('[data-action="problems"]')).toHaveAttribute('data-errors', '0');
  await expect(page.locator('[data-action="problems"]')).toHaveAttribute('data-warnings', '0');
  await expect(page.locator('#inspector')).toBeHidden();
});

test('opening the page writes nothing, not even a layout file', async ({ page, editor }) => {
  const before = { bonus: editor.read('bonus.go'), facts: editor.read('facts.go'), evaluator: editor.read('zz_infergo_gen.go') };
  await page.goto(editor.url);
  await ready(page);
  // Looking around the page is not arranging it either.
  await fit(page);
  await page.locator('[data-action="zoom-out"]').click();

  expect(editor.exists('infergo.layout.json')).toBe(false);
  expect({ bonus: editor.read('bonus.go'), facts: editor.read('facts.go'), evaluator: editor.read('zz_infergo_gen.go') }).toEqual(before);
  expect(editor.gofmtList('bonus.go', 'facts.go')).toBe('');
});

test('the API refuses requests without the session token, whichever origin sends them', async ({ app: page, editor }) => {
  const before = editor.read();
  // From the page's own origin, without the token the page was given.
  const fromPage = await page.evaluate(async () => {
    const send = (path, init) => fetch(path, init).then(response => response.status);
    const json = { 'content-type': 'application/json' };
    return {
      model: await send('/api/model'),
      apply: await send('/api/apply', { method: 'POST', headers: json, body: JSON.stringify({ op: { op: 'delete_rule', rule: 'FinalBonus' } }) }),
      layout: await send('/api/layout'),
      saveLayout: await send('/api/layout', { method: 'PUT', headers: json, body: JSON.stringify({ version: 1, nodes: {} }) }),
      open: await send('/api/open', { method: 'POST', headers: json, body: JSON.stringify({ rule: 'FinalBonus' }) }),
    };
  });
  expect(fromPage).toEqual({ model: 401, apply: 401, layout: 401, saveLayout: 401, open: 401 });

  const client = await request.newContext();
  try {
    expect((await client.get(`${editor.origin}/api/model?token=wrong`)).status()).toBe(401);
    expect((await client.post(`${editor.origin}/api/apply`, { data: { op: { op: 'delete_rule', rule: 'FinalBonus' } } })).status()).toBe(401);
    expect((await client.post(`${editor.origin}/api/open`, { data: { rule: 'FinalBonus' } })).status()).toBe(401);
    // A valid token does not help a request that names a foreign Host or Origin.
    const foreignHost = await client.get(`${editor.origin}/api/model?token=${editor.token}`, { headers: { Host: 'attacker.example' } });
    expect(foreignHost.ok()).toBe(false);
    const foreignOrigin = await client.post(`${editor.origin}/api/apply?token=${editor.token}`, {
      headers: { Origin: 'http://attacker.example' },
      data: { op: { op: 'delete_rule', rule: 'FinalBonus' } },
    });
    expect(foreignOrigin.ok()).toBe(false);
    const foreignLayout = await client.put(`${editor.origin}/api/layout?token=${editor.token}`, {
      headers: { Origin: 'http://attacker.example' },
      data: { version: 1, nodes: { 'rule:FinalBonus': { x: 1, y: 1 } } },
    });
    expect(foreignLayout.ok()).toBe(false);
    // The token itself works, so the refusals above are about the token and the origin.
    expect((await client.get(`${editor.origin}/api/model?token=${editor.token}`)).status()).toBe(200);
    expect((await client.get(`${editor.origin}/api/layout?token=${editor.token}`)).status()).toBe(200);
  } finally {
    await client.dispose();
  }
  expect(editor.read()).toBe(before);
  expect(editor.exists('infergo.layout.json')).toBe(false);
  await expect(page.locator('[data-node^="rule:"]')).toHaveCount(bonusRules);
});

test('Ctrl+C stops the server with exit code 0 and the page reports the lost connection', async ({ page }) => {
  const editor = await startEditor();
  try {
    await page.goto(editor.url);
    await ready(page);
    await expect(page.locator('#connection')).toBeHidden();
    expect(await editor.interrupt()).toBe(0);
    await expect(page.locator('#connection')).toBeVisible();
  } finally {
    await editor.stop();
  }
});
