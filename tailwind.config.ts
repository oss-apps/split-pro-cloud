import typography from '@tailwindcss/typography';
import type { Config } from 'tailwindcss';
import animate from 'tailwindcss-animate';

const config = {
  darkMode: ['class'],
  content: [
    './pages/**/*.{ts,tsx}',
    './components/**/*.{ts,tsx}',
    './app/**/*.{ts,tsx}',
    './src/**/*.{ts,tsx}',
  ],
  prefix: '',
  theme: {
    container: {
      center: true,
      padding: '2rem',
      screens: {
        '2xl': '1400px',
      },
    },
    extend: {
      colors: {
        border: 'hsl(var(--border))',
        input: 'hsl(var(--input))',
        ring: 'hsl(var(--ring))',
        background: 'hsl(var(--background))',
        foreground: 'hsl(var(--foreground))',
        primary: {
          DEFAULT: 'hsl(var(--primary))',
          foreground: 'hsl(var(--primary-foreground))',
        },
        secondary: {
          DEFAULT: 'hsl(var(--secondary))',
          foreground: 'hsl(var(--secondary-foreground))',
        },
        destructive: {
          DEFAULT: 'hsl(var(--destructive))',
          foreground: 'hsl(var(--destructive-foreground))',
        },
        muted: {
          DEFAULT: 'hsl(var(--muted))',
          foreground: 'hsl(var(--muted-foreground))',
        },
        accent: {
          DEFAULT: 'hsl(var(--accent))',
          foreground: 'hsl(var(--accent-foreground))',
        },
        popover: {
          DEFAULT: 'hsl(var(--popover))',
          foreground: 'hsl(var(--popover-foreground))',
        },
        card: {
          DEFAULT: 'hsl(var(--card))',
          foreground: 'hsl(var(--card-foreground))',
        },
        positive: 'hsl(var(--positive) / <alpha-value>)',
        negative: 'hsl(var(--negative) / <alpha-value>)',
        brand: 'hsl(var(--brand))',
        warning: 'hsl(var(--warning) / <alpha-value>)',
        // Category palette for stats (globals.css)
        cat: {
          food: 'hsl(var(--cat-food) / <alpha-value>)',
          travel: 'hsl(var(--cat-travel) / <alpha-value>)',
          home: 'hsl(var(--cat-home) / <alpha-value>)',
          utilities: 'hsl(var(--cat-utilities) / <alpha-value>)',
          entertainment: 'hsl(var(--cat-entertainment) / <alpha-value>)',
          life: 'hsl(var(--cat-life) / <alpha-value>)',
          general: 'hsl(var(--cat-general) / <alpha-value>)',
        },
        // Public site (SiteLayout) palette, light or dark from the system setting: see globals.css
        ink: {
          DEFAULT: 'rgb(var(--site-ink) / <alpha-value>)',
          soft: 'rgb(var(--site-ink-soft) / <alpha-value>)',
        },
        paper: 'rgb(var(--site-paper) / <alpha-value>)',
        sheet: 'rgb(var(--site-sheet) / <alpha-value>)',
        tray: 'rgb(var(--site-tray) / <alpha-value>)',
        key: 'rgb(var(--site-key) / <alpha-value>)',
        tone: 'rgb(var(--site-tone) / <alpha-value>)',
        raised: 'rgb(var(--site-raised) / <alpha-value>)',
        well: 'rgb(var(--site-well) / <alpha-value>)',
        device: 'rgb(var(--site-device) / <alpha-value>)',
        // Always-dark bands (open source, footer) in both themes
        band: {
          DEFAULT: 'rgb(var(--site-band) / <alpha-value>)',
          ink: 'rgb(var(--site-band-ink) / <alpha-value>)',
          soft: 'rgb(var(--site-band-soft) / <alpha-value>)',
          tone: 'rgb(var(--site-band-tone) / <alpha-value>)',
        },
      },
      // Use the accessible brand shade for text-primary, keeping signal orange for fills.
      textColor: {
        primary: { DEFAULT: 'hsl(var(--brand))' },
      },
      boxShadow: {
        key: 'var(--shadow-key)',
        'key-pressed': 'var(--shadow-key-pressed)',
        cap: 'var(--shadow-cap)',
        device: 'var(--shadow-device)',
        menu: 'var(--shadow-menu)',
        lift: 'var(--shadow-lift)',
      },
      fontFamily: {
        receipt: ['ui-monospace', 'Menlo', 'SFMono-Regular', 'monospace'],
      },
      borderRadius: {
        lg: 'var(--radius)',
        md: 'calc(var(--radius) - 2px)',
        sm: 'calc(var(--radius) - 4px)',
      },
      keyframes: {
        'accordion-down': {
          from: { height: '0' },
          to: { height: 'var(--radix-accordion-content-height)' },
        },
        'accordion-up': {
          from: { height: 'var(--radix-accordion-content-height)' },
          to: { height: '0' },
        },
        'caret-blink': {
          '0%,70%,100%': { opacity: '1' },
          '20%,50%': { opacity: '0' },
        },
      },
      animation: {
        'accordion-down': 'accordion-down 0.2s ease-out',
        'accordion-up': 'accordion-up 0.2s ease-out',
        'caret-blink': 'caret-blink 1.25s ease-out infinite',
      },
      // fontFamily: {
      //   sans: ["var(--font-geist-sans)"],
      //   mono: ["var(--font-geist-mono)"],
      // },
    },
  },
  plugins: [animate, typography],
} satisfies Config;

export default config;
