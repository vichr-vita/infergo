// Fact pills lead with the icon of the kind of Go value they hold, and inputs
// and requested outputs end in a role mark, so neither rests on colour.
const { test, expect, factNode, inspect } = require('./editor-fixture.cjs');

const icon = (page, fact, slot, name) => factNode(page, fact).locator(`.${slot} .icon-${name}`);

test('each fact pill leads with its type kind, and an input or requested output ends in a role mark', async ({ app: page }) => {
  for (const [fact, kind, glyph] of [
    ['active', 'bool', 'square-check'], ['role', 'string', 'type'], ['tenureMonths', 'number', 'hash'],
    ['paymentReadyCents', 'number', 'hash'], ['reviewRequired', 'string', 'type'],
  ]) {
    await expect(factNode(page, fact)).toHaveAttribute('data-type-kind', kind);
    await expect(icon(page, fact, 'node-icon', glyph)).toHaveCount(1);
  }
  await expect(icon(page, 'employeeID', 'node-role', 'log-in')).toHaveCount(1);
  await expect(icon(page, 'finalBonusCents', 'node-role', 'flag')).toHaveCount(1);
  await expect(factNode(page, 'cappedBonusCents').locator('.node-role')).toHaveCount(0);
  // A named type's tooltip says what kind it is.
  await expect(factNode(page, 'role')).toHaveAttribute('data-tip', 'Role (string) · input');
});

test("a type only the compiler can place gets its icon once the check is in", async ({ app: page, editor }) => {
  editor.editOutside('bonus.go', 'type Role string', 'type Role string\n\n// Describe names the role.\nfunc Describe(role Role) (describer fmt.Stringer) { return nil }');
  await expect(factNode(page, 'describer')).toHaveAttribute('data-type-kind', 'interface');
  await expect(icon(page, 'describer', 'node-icon', 'shapes')).toHaveCount(1);
  await expect(factNode(page, 'describer')).toHaveAttribute('data-tip', 'fmt.Stringer (interface) · derived');
});

test("an inspector chip leads with its fact's type icon and ends in its role mark", async ({ app: page }) => {
  await inspect(page, 'rule:FinalBonus');
  const chip = (list, fact) => page.locator(`#inspector .inspector-view:not([hidden]) [aria-label="${list}"] > li[data-key="${fact}"]`);
  await expect(chip('Results', 'finalBonusCents').locator('.chip-glyph .icon-hash')).toHaveCount(1);
  await expect(chip('Results', 'finalBonusCents').locator('.chip-mark .icon-flag')).toBeVisible();
  await expect(chip('Reads', 'cappedBonusCents').locator('.chip-mark')).toBeHidden();
});
