// Undo, redo, and the History popover. Undo must write back the exact bytes,
// and a change made outside the editor is an entry of its own.
const { test, expect, ruleNode, factNode, toast, inspect, showNodes, pullFrom, centre, nameField, settled, inspectorTitle } = require('./editor-fixture.cjs');

test.describe.configure({ timeout: 90_000 });

const files = editor => ({ 'bonus.go': editor.read('bonus.go'), 'facts.go': editor.read('facts.go') });
const view = page => page.locator('#inspector .inspector-view:not([hidden])');
const entries = page => page.locator('#history-popover .history-list > li:not(.history-cursor)');

/**
 * Performs a gesture, then undoes and redoes it. After undo both Go files are
 * byte for byte what they were before. After redo they match the gesture's
 * result. `keyboard` undoes with Ctrl+Z and redoes with Ctrl+Shift+Z instead of
 * the top bar's buttons.
 */
async function roundTrip(page, editor, label, gesture, { keyboard = false } = {}) {
  const before = files(editor);
  await gesture();
  await expect(toast(page)).toContainText(label);
  const after = files(editor);
  expect(after, `${label} changes a file`).not.toEqual(before);
  await settled(page);

  if (keyboard) {
    await page.locator('#graph-root').focus();
    await page.keyboard.press('Control+z');
  } else {
    await page.locator('#undo').click();
  }
  await expect.poll(() => files(editor), { message: `undo of ${label}` }).toEqual(before);
  await expect(toast(page)).toContainText('Undid');

  if (keyboard) {
    await page.keyboard.press('Control+Shift+z');
  } else {
    await page.locator('#redo').click();
  }
  await expect.poll(() => files(editor), { message: `redo of ${label}` }).toEqual(after);
  await expect(toast(page)).toContainText('Redid');
  await settled(page);
}

test('undo and redo restore exact bytes for wiring, unwiring, renaming, new rules, deleting, and rewording', async ({ app: page, editor }) => {
  await roundTrip(page, editor, 'Added read financeRequired bool to ReviewRequired', async () => {
    await showNodes(page, ['fact:financeRequired', 'rule:ReviewRequired']);
    await pullFrom(page, 'fact:financeRequired', await centre(ruleNode(page, 'ReviewRequired')));
    await page.mouse.up();
  });

  await roundTrip(page, editor, 'Removed read financeRequired from ReviewRequired', async () => {
    await inspect(page, 'rule:ReviewRequired');
    await page.getByRole('button', { name: 'Remove read financeRequired' }).click();
  }, { keyboard: true });

  await roundTrip(page, editor, 'Renamed fact finalBonusCents to finalPayoutCents', async () => {
    await factNode(page, 'finalBonusCents').focus();
    await page.keyboard.press('F2');
    await page.keyboard.press('Control+A');
    await page.keyboard.type('finalPayoutCents');
    await page.keyboard.press('Enter');
  });

  await roundTrip(page, editor, 'Added rule LoyaltyTopUp', async () => {
    await page.locator('#graph-root').focus();
    await page.keyboard.press('n');
    await expect(nameField(page)).toBeFocused();
    await page.keyboard.type('LoyaltyTopUp');
    await page.keyboard.press('Enter');
  });

  await roundTrip(page, editor, 'Deleted rule LoyaltyTopUp', async () => {
    await inspect(page, 'rule:LoyaltyTopUp');
    // Nothing reads LoyaltyTopUp's result, so Delete acts at once.
    await view(page).locator('[data-action="delete"]').click();
  });

  await roundTrip(page, editor, 'Rewrote the requirement of TenureAward', async () => {
    await inspect(page, 'rule:TenureAward');
    await view(page).locator('.inspector-requirement').click();
    await page.getByRole('textbox', { name: 'Requirement of TenureAward' }).fill('TenureAward adds 60,000 cents after three years. BR-15.');
    await page.keyboard.press('Enter');
  }, { keyboard: true });
});

test('undoing a type fix restores the broken file, and redoing it repairs the file again', async ({ app: page, editor }) => {
  const good = editor.read();
  editor.editOutside('bonus.go', 'func FinanceRequired(cappedBonusCents uint64)', 'func FinanceRequired(cappedBonusCents uint32)');
  await inspect(page, 'rule:FinanceRequired');
  await view(page).locator('.fix', { hasText: 'Use uint64 in FinanceRequired' }).click();
  await expect.poll(() => editor.read()).toBe(good);
  await page.locator('#undo').click();
  await expect.poll(() => editor.read()).toContain('cappedBonusCents uint32');
  await page.locator('#redo').click();
  await expect.poll(() => editor.read()).toBe(good);
});

test('an outside edit is an entry of its own and blocks undo of older entries in that file', async ({ app: page, editor }) => {
  await inspect(page, 'rule:ReviewRequired');
  await view(page).locator('[data-action="add-read"]').click();
  await view(page).getByRole('combobox').fill('financeRequired');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(toast(page)).toContainText('Added read financeRequired bool to ReviewRequired');

  editor.editOutside('bonus.go', 'return tenureMonths >= 12', 'return tenureMonths >= 13');
  await page.locator('[data-action="history"]').click();
  await expect(page.locator('#history-popover')).toBeVisible();
  await expect(entries(page)).toHaveCount(2);
  // Newest first.
  await expect(entries(page).nth(0)).toContainText('Changed bonus.go in another editor');
  await expect(entries(page).nth(0)).toContainText('bonus.go +1 −1');
  await expect(entries(page).nth(0)).toContainText('Outside');
  await expect(entries(page).nth(1)).toContainText('Added read financeRequired bool to ReviewRequired');
  await expect(entries(page).nth(1)).toHaveClass(/blocked/);
  await expect(entries(page).nth(1).locator('.history-locked')).toBeVisible();

  // The outside edit itself undoes, and the older entry stays blocked.
  const withOutside = editor.read();
  await page.locator('#undo').click();
  await expect.poll(() => editor.read()).not.toBe(withOutside);
  expect(editor.read()).toContain('return tenureMonths >= 12');
  expect(editor.read()).toContain('approvalsSatisfied bool, financeRequired bool)');
});

test('the History popover lists each change, and Undo to here steps back to that point', async ({ app: page, editor }) => {
  const start = files(editor);
  await inspect(page, 'rule:ReviewRequired');
  await view(page).locator('[data-action="add-read"]').click();
  await view(page).getByRole('combobox').fill('financeRequired');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(toast(page)).toContainText('Added read financeRequired bool to ReviewRequired');
  await inspect(page, 'rule:TenureAward');
  await view(page).locator('.inspector-requirement').click();
  await page.getByRole('textbox', { name: 'Requirement of TenureAward' }).fill('TenureAward adds 60,000 cents after three years. BR-15.');
  await page.keyboard.press('Enter');
  await expect(toast(page)).toContainText('Rewrote the requirement of TenureAward');

  await page.locator('[data-action="history"]').click();
  await expect(entries(page)).toHaveCount(2);
  await expect(entries(page).nth(0)).toContainText('Rewrote the requirement of TenureAward');
  await expect(entries(page).nth(1)).toContainText('Added read financeRequired bool');
  // Undo to here on the older entry undoes both.
  await entries(page).nth(1).getByRole('button', { name: /^Undo / }).click();
  await expect.poll(() => files(editor)).toEqual(start);
  await expect(page.locator('#history-popover .history-cursor')).toHaveCount(1);
  await expect(entries(page).nth(0)).toHaveClass(/undone/);
  await expect(entries(page).nth(1)).toHaveClass(/undone/);
  await expect(page.locator('#undo')).toBeDisabled();
  await expect(page.locator('#redo')).toBeEnabled();

  // Redo to here on the newest brings both back.
  await entries(page).nth(0).getByRole('button', { name: /^Redo / }).click();
  await expect(entries(page).nth(0)).not.toHaveClass(/undone/);
  await expect(page.locator('#redo')).toBeDisabled();
  expect(editor.read()).toContain('approvalsSatisfied bool, financeRequired bool)');
});

test('the Undo and Redo buttons are off until there is something to undo or redo', async ({ app: page }) => {
  await expect(page.locator('#undo')).toBeDisabled();
  await expect(page.locator('#redo')).toBeDisabled();
  await page.locator('[data-action="history"]').click();
  await expect(page.locator('#history-popover')).toContainText('No changes yet');
});

test('a toast that was told the pointer entered it, and never that it left, still leaves once the pointer is elsewhere', async ({ app: page }) => {
  await page.locator('#graph-root').focus();
  await page.keyboard.press('n');
  await expect(nameField(page)).toBeFocused();
  await page.keyboard.type('SpareRule');
  await page.keyboard.press('Enter');
  await expect(ruleNode(page, 'SpareRule')).toBeFocused();
  await settled(page);
  await page.keyboard.press('Delete');
  await expect(toast(page)).toContainText('Deleted rule SpareRule');
  // What a browser does when the toast slides out from under a still pointer: pointerenter, and no pointerleave.
  await page.mouse.move(40, 300);
  await toast(page).dispatchEvent('pointerenter');
  await expect(toast(page)).toBeHidden({ timeout: 8000 });

  // With the pointer really on it, it stays past its six seconds, and leaves six seconds after the pointer does.
  await page.keyboard.press('Control+z');
  await expect(toast(page)).toBeVisible();
  await toast(page).hover();
  await page.waitForTimeout(7000);
  await expect(toast(page)).toBeVisible();
  await page.mouse.move(40, 300);
  await expect(toast(page)).toBeHidden({ timeout: 8000 });
});

test('Undo in the toast brings a deleted rule back selected, with focus on its node', async ({ app: page }) => {
  await page.locator('#graph-root').focus();
  await page.keyboard.press('n');
  await expect(nameField(page)).toBeFocused();
  await page.keyboard.type('SpareRule');
  await page.keyboard.press('Enter');
  await expect(ruleNode(page, 'SpareRule')).toBeFocused();
  await settled(page);
  // Nothing reads its result, so Delete deletes at once and takes the selection with it.
  await page.keyboard.press('Delete');
  await expect(ruleNode(page, 'SpareRule')).toHaveCount(0);
  await expect(page.locator('#inspector')).toBeHidden();

  await expect(toast(page)).toContainText('Deleted rule SpareRule');
  await toast(page).locator('[data-action="toast-action"]').click();
  await expect(ruleNode(page, 'SpareRule')).toHaveCount(1);
  await expect(inspectorTitle(page)).toHaveText('SpareRule');
  await expect(ruleNode(page, 'SpareRule')).toBeFocused();
});
