// The Settings popover in the top bar: the Space mode effects (effects.ts),
// each with how much it costs while the editor is left alone. main.ts calls
// bindSettings() with the gear button and the `.popover` it opens. A change
// applies at once and is kept for the next visit; Reset puts every effect back
// to its default. The popover also opens in Light mode, where its heading says
// the effects show only in Space mode.
//
// An effect with two states is a `.switch`; one with more is a `.segmented`
// group of native radios, so the arrow keys move through it and a screen
// reader names it from its label. The wave's own choices are turned off with
// the wave.
import { h, setText } from './dom';
import { effectChoices, effects, resetEffects, setEffects, type Effects } from './effects';
import { icon } from './icons';
import { currentTheme } from './theme';
import { popover } from './widgets/popover';

/** The keys of the effects with more than two choices: each is a row of segments. */
type ChoiceKey = { [Key in keyof Effects]: Effects[Key] extends boolean ? never : Key }[keyof Effects];
/** The keys of the effects that are on or off: each is a switch. */
type SwitchKey = Exclude<keyof Effects, ChoiceKey>;

/** What each setting is called, and what it costs at rest, next to the others. */
const labels: { [Key in keyof Effects]: { label: string; hint: string } } = {
  float: { label: 'Floating cards', hint: 'Smooth costs the most; Stepped about half' },
  wave: { label: 'Wave', hint: 'Moderate cost' },
  waveInterval: { label: 'Interval', hint: 'Longer costs less' },
  waveSpeed: { label: 'Speed', hint: 'Faster costs less' },
  waveRate: { label: 'Smoothness', hint: 'Higher costs more' },
  dust: { label: 'Dust', hint: 'Moderate while cards float smoothly' },
  twinkle: { label: 'Twinkling stars', hint: 'Light' },
  flashlight: { label: 'Flashlight', hint: 'Only while the pointer moves' },
};

/** How each choice of a segmented setting reads. */
const choiceText: { [Key in ChoiceKey]: (value: Effects[Key]) => string } = {
  float: value => ({ off: 'Off', stepped: 'Stepped', smooth: 'Smooth' })[value],
  waveInterval: value => (value < 60 ? `${value} s` : `${value / 60} min`),
  waveSpeed: value => `${value}×`,
  waveRate: value => `${value} fps`,
};

let ids = 0;

/** A setting's label and hint, with ids for the control that they name and describe. */
function caption(key: keyof Effects) {
  const id = `setting-${key}-${++ids}`;
  const { label, hint } = labels[key];
  return {
    labelId: `${id}-label`, hintId: `${id}-hint`,
    text: h('span', { class: 'setting-text' }, h('span', { class: 'setting-label', id: `${id}-label` }, label), h('span', { class: 'setting-hint', id: `${id}-hint` }, hint)),
  };
}

/** A row with a switch for an effect that is on or off. */
function switchRow(key: SwitchKey): { row: HTMLElement; draw(): void } {
  const { labelId, hintId, text } = caption(key);
  const control = h('button', { type: 'button', role: 'switch', class: 'switch', 'data-setting': key, 'aria-labelledby': labelId, 'aria-describedby': hintId });
  control.addEventListener('click', () => setEffects({ [key]: !effects()[key] }));
  return {
    row: h('div', { class: 'setting' }, text, control),
    draw: () => control.setAttribute('aria-checked', String(effects()[key])),
  };
}

/** A row with one segment per choice of an effect, under its label. */
function choiceRow<Key extends ChoiceKey>(key: Key): { row: HTMLElement; draw(): void; enable(on: boolean): void } {
  const { labelId, hintId, text } = caption(key);
  const name = `${labelId}-choice`;
  const choices = effectChoices[key];
  const radios = choices.map(value => {
    const radio = h('input', { type: 'radio', class: 'sr-only', name, value: String(value) });
    radio.addEventListener('change', () => { if (radio.checked) setEffects({ [key]: value }); });
    return { value, radio, segment: h('label', { class: 'segment' }, radio, h('span', {}, choiceText[key](value))) };
  });
  const group = h('div', { class: 'segmented', role: 'radiogroup', 'data-setting': key, 'aria-labelledby': labelId, 'aria-describedby': hintId }, ...radios.map(({ segment }) => segment));
  return {
    row: h('div', { class: 'setting setting-choice' }, text, group),
    draw: () => { for (const { value, radio } of radios) radio.checked = effects()[key] === value; },
    enable: on => { for (const { radio } of radios) radio.disabled = !on; },
  };
}

/** Makes `button` open the Settings popover `panel`, and fills the panel. */
export function bindSettings(button: HTMLButtonElement, panel: HTMLElement) {
  const note = h('span', { class: 'popover-heading-note' });
  const float = choiceRow('float');
  const wave = switchRow('wave');
  const waveChoices = [choiceRow('waveInterval'), choiceRow('waveSpeed'), choiceRow('waveRate')];
  const others = [switchRow('dust'), switchRow('twinkle'), switchRow('flashlight')];
  const reset = h('button', { type: 'button', class: 'btn btn-ghost btn-sm settings-reset', 'data-action': 'reset-effects' }, icon('rotate-ccw', 14), 'Reset to defaults');
  reset.addEventListener('click', () => resetEffects());
  panel.append(
    h('h2', { class: 'popover-heading', id: 'settings-title' }, 'Space mode effects', note),
    h('div', { class: 'settings-group' }, float.row),
    h('div', { class: 'settings-group' }, wave.row, ...waveChoices.map(choice => choice.row)),
    h('div', { class: 'settings-group' }, ...others.map(other => other.row)),
    h('div', { class: 'settings-foot' }, reset),
  );

  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const draw = () => {
    for (const row of [float, wave, ...waveChoices, ...others]) row.draw();
    for (const choice of waveChoices) choice.enable(effects().wave);
    setText(note, currentTheme() !== 'space' ? 'Off in Light mode' : reduced.matches ? 'Reduced motion on' : '');
  };
  draw();
  document.addEventListener('infergo:effects', draw);
  document.addEventListener('infergo:theme', draw);
  reduced.addEventListener('change', draw);

  popover(button, panel, {
    focus: () => panel.querySelector<HTMLElement>('.segmented input:checked') ?? undefined,
  });
}
