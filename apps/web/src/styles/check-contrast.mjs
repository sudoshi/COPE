/* global document, getComputedStyle, CSS */
import { URL } from 'node:url';
import console from 'node:console';
import process from 'node:process';
// Run npm run check:contrast in apps/web with Playwright Chromium installed.
// Evaluate the real CSS cascade (including legacy aliases) without a dev server.
import { chromium } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';

const read = file => readFile(new URL(file, import.meta.url), 'utf8');
const html = await read('../../index.html');
const bootstrap = html.match(/<script>([\s\S]*?)<\/script>/)?.[1];
assert(bootstrap, 'Missing pre-paint theme bootstrap');
const hash = createHash('sha256').update(bootstrap).digest('base64');
assert(html.includes("'sha256-" + hash + "'"), 'Theme bootstrap CSP hash is stale');

const sheets = await Promise.all(['tokens-base', 'tokens-light', 'tokens-dark', 'compat']
  .map(name => read('./themes/' + name + '.css')));
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.addStyleTag({ content: sheets.join('\n') });
  for (const theme of ['light', 'dark']) {
    const result = await page.evaluate(mode => {
      const root = document.documentElement;
      root.dataset.theme = mode;
      const styles = getComputedStyle(root);
      const probe = document.createElement('span');
      document.body.append(probe);
      const channels = name => {
        const value = styles.getPropertyValue('--' + name).trim();
        if (!value) throw new Error('Undefined token ' + name);
        const color = /^\d+\s+\d+\s+\d+$/.test(value) ? 'rgb(' + value + ')' : value;
        if (!CSS.supports('color', color)) throw new Error('Invalid color ' + name + ': ' + value);
        probe.style.color = color;
        const rgb = getComputedStyle(probe).color;
        if (!rgb.startsWith('rgb(')) throw new Error('Expected opaque sRGB for ' + name);
        return rgb.match(/\d+/g).map(Number);
      };
      const luminance = rgb => rgb.reduce((sum, c, i) => {
        const s = c / 255;
        const linear = s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
        return sum + linear * [0.2126, 0.7152, 0.0722][i];
      }, 0);
      const failures = [];
      let minimum = Infinity;
      let count = 0;
      function check(text, surface) {
        const a = luminance(channels(text));
        const b = luminance(channels(surface));
        const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
        count++;
        minimum = Math.min(minimum, ratio);
        if (ratio < 4.5) failures.push(text + ' on ' + surface + ' = ' + ratio.toFixed(3));
      }
      const all = [...styles].filter(key => key.startsWith('--')).map(key => key.slice(2));
      const signals = ['signal-info', 'signal-optimal', 'signal-caution', 'signal-critical', 'signal-derived'];
      const inks = ['bright', 'dim', 'ghost', 'primary', 'brand', 'brand-ink', 'brand-deep',
        'chart-label', 'chart-axis', 'text-primary', 'text-secondary', 'text-muted', 'text-disabled',
        'text-ghost', 'info', 'critical', 'success', 'warning', 'signal-elevated', ...signals];
      const surfaces = ['void', 's0', 's1', 's2', 'brand-soft', 'sidebar-bg', 'sidebar-bg-light',
        'surface-base', 'surface-raised', 'surface-overlay', 'surface-elevated',
        'surface-darkest', 'surface-accent', 'surface-highlight'];
      for (const name of all) {
        if (name.startsWith('surface-') && !surfaces.includes(name)) surfaces.push(name);
        if (name.startsWith('text-') && !inks.includes(name) && !styles.getPropertyValue('--' + name).trim().endsWith('rem')) inks.push(name);
      }
      for (const text of inks) for (const surface of surfaces) check(text, surface);
      for (const fill of ['primary', 'brand-deep', ...signals]) check('accent-fg', fill);
      for (const stop of ['action-start', 'action-end', 'crisis-start', 'crisis-end']) check('on-action', stop);
      for (let i = 1; i <= 10; i++) check('on-mood', 'mood-' + i);
      if (new Set(['brand', 'signal-elevated', ...signals].map(name => channels(name).join())).size !== 7) {
        failures.push('Signals and brand must be distinct');
      }
      probe.remove();
      return { failures, minimum, count };
    }, theme);
    console.log(theme, result.count, 'pairs, minimum', result.minimum.toFixed(3));
    if (result.failures.length) {
      console.error(result.failures.join('\n'));
      process.exitCode = 1;
    }
  }
} finally {
  await browser.close();
}
