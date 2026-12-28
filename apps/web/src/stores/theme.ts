import { create } from 'zustand';
import { applyPalette, DEFAULT_PALETTE, type Appearance } from '../styles/palettes.js';

export type ThemeMode = 'auto' | Appearance;
interface ThemeState {
  theme: ThemeMode;
  resolvedTheme: Appearance;
  paletteId: string;
  initFromStorage: () => void;
  setTheme: (theme: ThemeMode) => void;
  setPalette: (id: string) => void;
  toggleTheme: () => void;
}

const preference = window.matchMedia?.('(prefers-color-scheme: dark)');
const resolve = (mode: ThemeMode): Appearance =>
  mode === 'auto' ? (preference?.matches ? 'dark' : 'light') : mode;

export const useThemeStore = create<ThemeState>((set, get) => {
  function apply(theme: ThemeMode, id: string) {
    const resolvedTheme = resolve(theme);
    document.documentElement.dataset.theme = resolvedTheme;
    const paletteId = applyPalette(id, resolvedTheme);
    set({ theme, resolvedTheme, paletteId });
    try {
      localStorage.setItem('cope_theme', theme);
      localStorage.setItem('cope_palette', paletteId);
    } catch { /* Session-only when storage is blocked. */ }
  }

  function onSystemChange() {
    if (get().theme === 'auto') apply('auto', get().paletteId);
  }

  return {
    theme: 'auto', resolvedTheme: resolve('auto'), paletteId: DEFAULT_PALETTE,
    initFromStorage() {
      let mode: string | null = null;
      let palette: string | null = null;
      try {
        mode = localStorage.getItem('cope_theme');
        palette = localStorage.getItem('cope_palette');
      } catch { /* Fall back to system preferences. */ }
      apply(mode === 'dark' || mode === 'light' ? mode : 'auto', palette ?? DEFAULT_PALETTE);
      preference?.addEventListener('change', onSystemChange);
    },
    setTheme: mode => apply(mode, get().paletteId),
    setPalette: id => apply(get().theme, id),
    toggleTheme: () => apply(get().resolvedTheme === 'dark' ? 'light' : 'dark', get().paletteId),
  };
});

// Preserve the existing bootstrap and Admin commands.
export const themeActions = useThemeStore.getState();
