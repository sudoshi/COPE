import type { Config } from 'tailwindcss';
import animate from 'tailwindcss-animate';

const rgb = (name: string) => `rgb(var(--${name}) / <alpha-value>)`;
const surface = (name: string, text = 'bright') => ({
  DEFAULT: rgb(name), foreground: rgb(text),
});

export default {
  darkMode: ['selector', '[data-theme="dark"]'],
  content: ['./index.html', './src/**/*.{html,ts,tsx}'],
  safelist: ['text-soft', 'tabular-nums', 'bg-primary/10', 'text-muted-foreground', 'text-primary-foreground'],
  // Existing COPE controls already have a reset. Keep their native affordances.
  corePlugins: { preflight: false },
  theme: {
    extend: {
      colors: {
        void: rgb('void'), s0: rgb('s0'), s1: rgb('s1'), s2: rgb('s2'),
        bright: rgb('bright'), dim: rgb('dim'), ghost: rgb('ghost'), soft: rgb('ghost'),
        edge: rgb('edge'), border: rgb('edge'), input: rgb('edge'), ring: rgb('brand'),
        background: rgb('void'), foreground: rgb('bright'),
        primary: { ...surface('brand', 'accent-fg'), dark: rgb('brand-deep') },
        secondary: surface('s1'), muted: surface('s2', 'dim'), accent: surface('brand-soft', 'brand-ink'),
        card: surface('s0'), popover: surface('s0'), destructive: surface('signal-critical', 'accent-fg'),
        'accent-fg': rgb('accent-fg'),
        info: rgb('signal-info'), optimal: rgb('signal-optimal'), caution: rgb('signal-caution'),
        critical: rgb('signal-critical'), derived: rgb('signal-derived'),
        // Medgnosis utility aliases for the incoming component library.
        teal: { DEFAULT: rgb('brand'), dark: rgb('brand-deep') },
        emerald: rgb('signal-optimal'), amber: rgb('signal-caution'), gold: rgb('signal-caution'),
        crimson: rgb('signal-critical'), violet: rgb('signal-derived'),
      },
      // Legacy text-muted is a label, while bg-muted is a shadcn surface.
      textColor: { muted: { DEFAULT: rgb('ghost'), foreground: rgb('dim') } },
      fontFamily: {
        sans: ['var(--font-body)'], display: ['var(--font-display)'], mono: ['var(--font-mono)'],
      },
      fontSize: { xs: '0.75rem', sm: '0.8125rem', base: '0.875rem' },
      borderRadius: { card: 'var(--radius-card)', control: 'var(--radius-button)' },
      boxShadow: { card: 'var(--shadow-card)', soft: 'var(--shadow-soft)' },
    },
  },
  plugins: [animate],
} satisfies Config;
