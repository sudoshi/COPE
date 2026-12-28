import base from './themes/tokens-base.css?raw';
import light from './themes/tokens-light.css?raw';
import dark from './themes/tokens-dark.css?raw';
import compat from './themes/compat.css?raw';

const cssSource = [base, light, dark, compat].join('\n');
const names = [...new Set(Array.from(cssSource.matchAll(/^\s*(--[\w-]+):/gm), m => m[1]!))].sort();
const buttons = document.querySelectorAll<HTMLButtonElement>('button[data-mode]');

function render(mode: 'light' | 'dark') {
  // Preview only. A developer's saved clinician preferences must survive.
  const root = document.documentElement;
  root.dataset.theme = mode;
  const css = getComputedStyle(root);
  for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.mode === mode));
  function swatches(id: string, keys: string[]) {
    document.getElementById(id)!.replaceChildren(...keys.map(key => {
      const item = document.createElement('div');
      item.className = 'swatch';
      const color = css.getPropertyValue('--' + key).trim();
      const chip = document.createElement('i');
      chip.style.background = 'rgb(' + color + ')';
      const hex = document.createElement('small');
      hex.textContent = '#' + color.split(/\s+/).map(n => Number(n).toString(16).padStart(2, '0')).join('').toUpperCase();
      const label = key.replace(/^(brand|signal)-/, '');
      item.append(chip, label.charAt(0).toUpperCase() + label.slice(1), hex);
      return item;
    }));
  }
  swatches('surfaces', ['void', 's0', 's1', 's2', 'edge', 'bright', 'dim', 'ghost']);
  swatches('brand', ['primary', 'brand-deep', 'brand-soft', 'brand-ink']);
  swatches('signals', ['signal-info', 'signal-optimal', 'signal-caution', 'signal-critical', 'signal-derived']);
  document.getElementById('mood')!.replaceChildren(...Array.from({ length: 10 }, (_, index) => {
    const step = document.createElement('span');
    step.textContent = String(index + 1);
    step.style.background = 'var(--mood-' + step.textContent + ')';
    return step;
  }));
  document.getElementById('tokens')!.replaceChildren(...names.map(name => {
    const row = document.createElement('div');
    const value = document.createElement('code');
    value.textContent = css.getPropertyValue(name).trim();
    row.append(name, value);
    return row;
  }));
}

for (const button of buttons) button.onclick = () => render(button.dataset.mode === 'dark' ? 'dark' : 'light');
render(new URLSearchParams(location.search).get('theme') === 'dark' ? 'dark' : 'light');
