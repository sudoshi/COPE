// Palette CSS lives in the theme sheets so the first frame and React agree.
// Only brand channels can be overridden. Clinical signals are never palette keys.
export type Appearance = 'light' | 'dark';
type Brand = 'primary' | 'brand-deep' | 'brand-soft' | 'brand-ink';
export interface PaletteDefinition {
  id: string;
  name: string;
  description: string;
  preview: [string, string, string];
  overrides?: Record<Appearance, Partial<Record<Brand, string>>>;
}

export const DEFAULT_PALETTE = 'cope-blue';
export const PALETTES: PaletteDefinition[] = [{
  id: DEFAULT_PALETTE,
  name: 'COPE Blue',
  description: 'Sapphire by day, soft blue at night',
  preview: ['#245DA8', '#8AC1FF', '#0D192D'],
}];

export function applyPalette(id: string, appearance: Appearance): string {
  const palette = PALETTES.find(p => p.id === id) ?? PALETTES[0]!;
  const root = document.documentElement;
  root.dataset.palette = palette.id;
  for (const key of ['primary', 'brand-deep', 'brand-soft', 'brand-ink'] as const) {
    const channels = palette.overrides?.[appearance][key];
    if (channels) root.style.setProperty('--' + key, channels);
    else root.style.removeProperty('--' + key);
  }
  return palette.id;
}
