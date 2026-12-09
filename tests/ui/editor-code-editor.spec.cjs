// Edit opens the rule in the user's code editor: the node's own Edit button,
// the inspector's, a double click, and Enter all send the server the rule's
// name, and the server runs the editor command at the rule's file and line.
// The command here is a fake that logs what it was called with.
const { test, expect, startEditor, ready, ruleNode, toast, showNode, inspect, bonusRules } = require('./editor-fixture.cjs');

test.describe.configure({ timeout: 60_000 });

/** The call the fake editor should get for the rule: its file's absolute path and the line of its function. */
const callFor = (editor, rule) => ({ file: editor.path('bonus.go'), line: editor.lineOf(`func ${rule}(`), column: 1 });

/** Waits for the newest call to the fake editor and returns it. */
const lastCall = async (editor, count) => {
  await expect.poll(() => editor.editorCalls().length).toBe(count);
  return editor.editorCalls().at(-1);
};

const shownEdit = page => page.locator('#inspector .inspector-view:not([hidden]) [data-action="edit"]');

test('the Edit button on a rule node opens its function in the editor', async ({ app: page, editor }) => {
  await showNode(page, 'rule:FinalBonus');
  expect(editor.editorCalls()).toEqual([]);
  await ruleNode(page, 'FinalBonus').hover();
  await ruleNode(page, 'FinalBonus').locator('[data-action="edit"]').click();
  expect(await lastCall(editor, 1)).toEqual(callFor(editor, 'FinalBonus'));
});

test('the inspector\'s Edit button, a double click, and Enter each open the rule in the editor', async ({ app: page, editor }) => {
  await inspect(page, 'rule:TenureAward');
  expect(editor.editorCalls()).toEqual([]);
  await expect(shownEdit(page)).toBeVisible();
  await shownEdit(page).click();
  expect(await lastCall(editor, 1)).toEqual(callFor(editor, 'TenureAward'));

  await showNode(page, 'rule:ReviewRequired');
  await ruleNode(page, 'ReviewRequired').locator('.node-name').dblclick();
  expect(await lastCall(editor, 2)).toEqual(callFor(editor, 'ReviewRequired'));

  await ruleNode(page, 'CappedBonus').focus();
  await page.keyboard.press('Enter');
  expect(await lastCall(editor, 3)).toEqual(callFor(editor, 'CappedBonus'));
  // Opening a rule is not an edit of the ruleset.
  await expect(page.locator('#undo')).toBeDisabled();
});

test('a fact\'s Edit opens its field in facts.go, and a derived fact opens its first producer', async ({ app: page, editor }) => {
  await inspect(page, 'fact:employeeID');
  await shownEdit(page).click();
  expect(await lastCall(editor, 1)).toEqual({ file: editor.path('facts.go'), line: editor.lineOf('`fact:"employeeID"`', 'facts.go'), column: 1 });

  await inspect(page, 'fact:finalBonusCents');
  await shownEdit(page).click();
  expect(await lastCall(editor, 2)).toEqual({ file: editor.path('facts.go'), line: editor.lineOf('`fact:"finalBonusCents"`', 'facts.go'), column: 1 });

  await inspect(page, 'fact:cappedBonusCents');
  await shownEdit(page).click();
  expect(await lastCall(editor, 3)).toEqual(callFor(editor, 'CappedBonus'));
});

test('INFERGEN_EDITOR gives the same command as --editor', async ({ page }) => {
  const editor = await startEditor({ via: 'env' });
  try {
    await page.goto(editor.url);
    await ready(page);
    await inspect(page, 'rule:FinalBonus');
    await shownEdit(page).click();
    expect(await lastCall(editor, 1)).toEqual(callFor(editor, 'FinalBonus'));
  } finally {
    expect(await editor.stop()).toBe(0);
  }
});

test('an editor command that cannot start shows an error that names --editor, and the page keeps working', async ({ page }) => {
  const editor = await startEditor({ editor: '/nonexistent/infergo-test-editor {file}:{line}' });
  try {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(editor.url);
    await ready(page);
    await inspect(page, 'rule:FinalBonus');
    await shownEdit(page).click();

    await expect(toast(page)).toHaveAttribute('data-kind', 'error');
    await expect(toast(page)).toContainText('--editor');
    // Nothing else broke: the selection is kept, and the canvas still answers.
    await expect(page.locator('[data-node^="rule:"]')).toHaveCount(bonusRules);
    await expect(page.locator('#inspector')).toHaveAttribute('data-kind', 'rule');
    await inspect(page, 'fact:active');
    await expect(page.locator('#connection')).toBeHidden();
    expect(errors).toEqual([]);
  } finally {
    expect(await editor.stop()).toBe(0);
  }
});

test('a successful Edit shows one toast with the file and line, a repeat does not stack another, and it leaves after about two seconds', async ({ app: page, editor }) => {
  await inspect(page, 'rule:TenureAward');
  expect(await page.locator('#toast:not([hidden])').count()).toBe(0);
  for (let press = 1; press <= 3; press++) {
    await shownEdit(page).click();
    await lastCall(editor, press);
  }
  await expect(toast(page)).toHaveAttribute('data-kind', 'opened');
  await expect(toast(page)).toHaveText(`bonus.go:${editor.lineOf('func TenureAward(')}`);
  await expect(page.locator('.toast')).toHaveCount(1);
  // An error and a receipt wait six seconds; this one does not.
  await expect(toast(page)).toHaveCount(0, { timeout: 4000 });
});

test('a receipt with a note stays, shows the note, and its Edit opens the rule in the code editor', async ({ app: page, editor }) => {
  // A body that already uses the new result's name keeps its returns, and the receipt says one needs updating.
  editor.editOutside('bonus.go', '\treturn tenureMonths >= 12\n', '\ttenureBand := tenureMonths >= 12\n\treturn tenureBand\n');
  await inspect(page, 'rule:TenureEligible');
  await page.locator('#inspector .inspector-view:not([hidden]) [data-action="add-result"]').click();
  await page.getByRole('textbox', { name: 'Result name' }).fill('tenureBand');
  await page.getByLabel('Go type').fill('bool');
  await page.keyboard.press('Enter');

  await expect(toast(page)).toHaveAttribute('data-kind', 'receipt');
  await expect(toast(page).locator('.toast-note')).toBeVisible();
  await expect(toast(page).locator('.toast-note')).toHaveText('1 return in the body needs updating');
  // Any other toast leaves after six seconds; this one stays.
  await page.waitForTimeout(6500);
  await expect(toast(page)).toBeVisible();
  await toast(page).locator('[data-action="toast-edit"]').click();
  expect(await lastCall(editor, 1)).toEqual(callFor(editor, 'TenureEligible'));
});
