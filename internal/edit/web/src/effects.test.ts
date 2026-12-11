import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultEffects, effectChoices, isChoice, loadEffects, parseEffects, saveEffects, storageKey, type EffectKey, type Effects } from './effects';

/** A Storage held in a Map, or one whose every call throws, as a browser with blocked site data does. */
function memory(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, getItem: key => data.get(key) ?? null, setItem: (key, value) => void data.set(key, value), removeItem: key => void data.delete(key) };
}
const blocked = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); }, removeItem: () => { throw new Error('blocked'); } };

test('the defaults are the full show, and each is one of its own choices', () => {
  assert.deepEqual(defaultEffects, { float: 'smooth', wave: true, waveInterval: 5, waveSpeed: 1, waveRate: 30, dust: true, flashlight: true, twinkle: true });
  for (const key of Object.keys(effectChoices) as EffectKey[]) assert.ok(isChoice(key, defaultEffects[key]), key);
  assert.deepEqual(parseEffects(null), defaultEffects);
  assert.deepEqual(loadEffects(undefined), defaultEffects);
  assert.deepEqual(loadEffects(blocked), defaultEffects);
});

test('a stored value that is not one of its choices falls back to its default, and the rest are kept', () => {
  for (const raw of ['', 'not json', '[]', '"smooth"', '42', 'null', '{}']) assert.deepEqual(parseEffects(raw), defaultEffects, raw);
  const parsed = parseEffects(JSON.stringify({ float: 'wobbly', wave: 'false', waveInterval: 7, waveSpeed: 2, waveRate: '60', dust: false, flashlight: null, extra: 1 }));
  assert.deepEqual(parsed, { ...defaultEffects, waveSpeed: 2, dust: false });
  assert.equal('extra' in parsed, false);
  // A prototype key in the stored object is just another unknown key.
  assert.deepEqual(parseEffects('{"__proto__": {"float": "off"}}'), defaultEffects);
});

test('saved effects load back the same, only what differs from the defaults is kept, and a refused write says so', () => {
  const storage = memory();
  const chosen: Effects = { ...defaultEffects, float: 'stepped', wave: false, waveRate: 20 };
  assert.equal(saveEffects(storage, chosen), true);
  assert.deepEqual(JSON.parse(storage.data.get(storageKey)!), { float: 'stepped', wave: false, waveRate: 20 });
  assert.deepEqual(loadEffects(storage), chosen);
  // Back to the defaults, nothing is kept.
  assert.equal(saveEffects(storage, { ...defaultEffects }), true);
  assert.equal(storage.data.has(storageKey), false);
  assert.deepEqual(loadEffects(storage), defaultEffects);
  assert.equal(saveEffects(blocked, chosen), false);
  assert.equal(saveEffects(undefined, chosen), false);
});
