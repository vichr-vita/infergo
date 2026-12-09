// Outside edits: the Go files are the source of truth and an IDE may change
// them at any time. The page follows, and a node the user has placed stays
// where it is.
const { test, expect, bonusNodes, ruleNode, factNode, positions, fit, moveTowardCentre, settled } = require('./editor-fixture.cjs');

test.describe.configure({ timeout: 60_000 });

const outsideRule = [
  '', '// OutsideRule is written in another editor. BR-98.',
  'func OutsideRule(tenureMonths uint16) (outsideRule bool) {', '\treturn tenureMonths > 99', '}', '',
].join('\n');

/** Arranges the page: the first move writes the layout file with every node in it. */
async function arrange(page, editor) {
  await fit(page);
  await moveTowardCentre(page, 'rule:FinalBonus');
  await expect.poll(() => Object.keys(editor.layout()?.nodes ?? {}).length).toBe(bonusNodes);
  return positions(page);
}

test('a rule added from outside appears as a node and its place is saved, without moving any other node', async ({ app: page, editor }) => {
  const before = await arrange(page, editor);
  editor.writeOutside('bonus.go', editor.read() + outsideRule);

  await expect(ruleNode(page, 'OutsideRule')).toBeVisible();
  await expect(factNode(page, 'outsideRule')).toBeVisible();
  await expect(page.locator('[data-edge="read:tenureMonths>OutsideRule"]')).toHaveCount(1);
  const after = await positions(page);
  expect(Object.fromEntries(Object.entries(after).filter(([key]) => key in before))).toEqual(before);
  expect(Object.keys(after)).toHaveLength(bonusNodes + 2);
  // The newcomers are on the file too, so the next session finds them where this one put them.
  await expect.poll(() => editor.layout().nodes['rule:OutsideRule']).toEqual({ x: Math.round(after['rule:OutsideRule'].x), y: Math.round(after['rule:OutsideRule'].y) });
  expect(editor.layout().nodes).toHaveProperty('fact:outsideRule');
  await settled(page);
});

test('a rule renamed from outside keeps its node\'s position', async ({ app: page, editor }) => {
  const before = await arrange(page, editor);
  const source = editor.read()
    .replace('// TenureEligible requires', '// TenureOK requires')
    .replace('func TenureEligible(', 'func TenureOK(');
  editor.writeOutside('bonus.go', source);

  await expect(ruleNode(page, 'TenureOK')).toBeVisible();
  await expect(ruleNode(page, 'TenureEligible')).toHaveCount(0);
  const after = await positions(page);
  expect(after['rule:TenureOK']).toEqual(before['rule:TenureEligible']);
  const { 'rule:TenureEligible': renamed, ...others } = before;
  expect(Object.fromEntries(Object.entries(after).filter(([key]) => key in others))).toEqual(others);
  await expect.poll(() => editor.layout().nodes['rule:TenureOK']).toEqual({ x: Math.round(renamed.x), y: Math.round(renamed.y) });
});

test('a rule deleted from outside leaves the other nodes where they are', async ({ app: page, editor }) => {
  const before = await arrange(page, editor);
  const source = editor.read();
  const start = source.indexOf('// TenureAward adds');
  const end = source.indexOf('\n}\n', start) + 3;
  editor.writeOutside('bonus.go', source.slice(0, start) + source.slice(end).replace(/^\n/, ''));

  await expect(ruleNode(page, 'TenureAward')).toHaveCount(0);
  const after = await positions(page);
  expect(Object.fromEntries(Object.entries(before).filter(([key]) => key in after))).toEqual(after);
  expect(after['rule:FinalBonus']).toEqual(before['rule:FinalBonus']);
});

test('before the user has arranged anything, an outside edit adds the node and still writes no layout file', async ({ app: page, editor }) => {
  editor.writeOutside('bonus.go', editor.read() + outsideRule);
  await expect(ruleNode(page, 'OutsideRule')).toBeVisible();
  await settled(page);
  expect(editor.exists('infergo.layout.json')).toBe(false);
});
