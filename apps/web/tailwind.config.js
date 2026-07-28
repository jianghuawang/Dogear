/**
 * Dogear design system.
 *
 * Colour, type and depth follow Apple's semantic structure — layered
 * backgrounds, four label ranks, four fill ranks, hairline separators — with
 * the neutrals warmed toward paper to keep Dogear's own identity. Every value
 * below is a token; nothing in a component should hard-code a colour, radius,
 * or shadow.
 *
 * See DESIGN.md for the reasoning behind each scale.
 *
 * @type {import('tailwindcss').Config}
 */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        /* Layered backgrounds — solid, so they accept opacity modifiers. */
        bg: 'rgb(var(--c-bg) / <alpha-value>)',
        grouped: 'rgb(var(--c-grouped) / <alpha-value>)',
        surface: 'rgb(var(--c-surface) / <alpha-value>)',
        'surface-2': 'rgb(var(--c-surface-2) / <alpha-value>)',

        /* Accent + status. */
        tint: 'rgb(var(--c-tint) / <alpha-value>)',
        'tint-fg': 'rgb(var(--c-tint-fg) / <alpha-value>)',
        danger: 'rgb(var(--c-danger) / <alpha-value>)',
        success: 'rgb(var(--c-success) / <alpha-value>)',

        /* Text ranks. Alpha is baked in, so no opacity modifier. */
        label: 'var(--label-1)',
        'label-2': 'var(--label-2)',
        'label-3': 'var(--label-3)',
        'label-4': 'var(--label-4)',

        /* Control fills, in descending prominence. */
        'fill-1': 'var(--fill-1)',
        'fill-2': 'var(--fill-2)',
        'fill-3': 'var(--fill-3)',
        'fill-4': 'var(--fill-4)',

        separator: 'var(--separator)',
        'separator-opaque': 'var(--separator-opaque)',
      },

      /**
       * Type scale. Tracking is size-specific — never one value for all
       * sizes: large text reads too loose as it grows and wants negative
       * tracking, small text wants a touch of positive. Leading tightens as
       * size grows.
       */
      fontSize: {
        'large-title': ['2.125rem', { lineHeight: '1.12', letterSpacing: '-0.022em', fontWeight: '700' }],
        'title-1': ['1.75rem', { lineHeight: '1.18', letterSpacing: '-0.019em', fontWeight: '700' }],
        'title-2': ['1.375rem', { lineHeight: '1.25', letterSpacing: '-0.016em', fontWeight: '650' }],
        'title-3': ['1.1875rem', { lineHeight: '1.3', letterSpacing: '-0.012em', fontWeight: '600' }],
        headline: ['1.0625rem', { lineHeight: '1.35', letterSpacing: '-0.011em', fontWeight: '600' }],
        body: ['1.0625rem', { lineHeight: '1.47', letterSpacing: '-0.006em' }],
        callout: ['1rem', { lineHeight: '1.38', letterSpacing: '-0.004em' }],
        subhead: ['0.9375rem', { lineHeight: '1.4', letterSpacing: '-0.002em' }],
        footnote: ['0.8125rem', { lineHeight: '1.38', letterSpacing: '0em' }],
        caption: ['0.75rem', { lineHeight: '1.33', letterSpacing: '0.002em' }],
        'caption-2': ['0.6875rem', { lineHeight: '1.27', letterSpacing: '0.006em' }],
      },

      fontFamily: {
        sans: [
          '-apple-system',
          'BlinkMacSystemFont',
          'SF Pro Text',
          'system-ui',
          'Segoe UI',
          'Roboto',
          'Helvetica Neue',
          'sans-serif',
        ],
        serif: ['Iowan Old Style', 'Palatino', 'Palatino Linotype', 'Georgia', 'Times New Roman', 'serif'],
        mono: ['SF Mono', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
      },

      fontWeight: {
        /* SF's intermediate weights, useful for hierarchy without size change. */
        450: '450',
        550: '550',
        650: '650',
      },

      borderRadius: {
        xs: '6px',
        sm: '8px',
        md: '10px',
        lg: '14px',
        xl: '18px',
        '2xl': '24px',
        '3xl': '32px',
        /* Sheet top corners on a full-width surface. */
        sheet: '20px',
      },

      boxShadow: {
        /* Layered and soft — bigger surfaces read as thicker. */
        chip: '0 1px 2px rgb(0 0 0 / 0.05), 0 1px 1px rgb(0 0 0 / 0.03)',
        card: '0 1px 3px rgb(0 0 0 / 0.06), 0 6px 16px -6px rgb(0 0 0 / 0.08)',
        popover: '0 4px 12px rgb(0 0 0 / 0.08), 0 16px 40px -12px rgb(0 0 0 / 0.18)',
        modal: '0 8px 24px rgb(0 0 0 / 0.10), 0 32px 72px -20px rgb(0 0 0 / 0.28)',
        panel: '-12px 0 40px -12px rgb(0 0 0 / 0.22)',
      },

      transitionTimingFunction: {
        /* Non-gesture transitions only; anything grabbable uses a spring. */
        standard: 'cubic-bezier(0.32, 0.72, 0, 1)',
        'standard-reverse': 'cubic-bezier(1, 0, 0.68, 0.28)',
      },

      spacing: {
        'safe-t': 'env(safe-area-inset-top, 0px)',
        'safe-b': 'env(safe-area-inset-bottom, 0px)',
        'safe-l': 'env(safe-area-inset-left, 0px)',
        'safe-r': 'env(safe-area-inset-right, 0px)',
        /* Minimum comfortable touch target. */
        touch: '44px',
      },

      /* Extra steps so tint/danger washes can be tuned finely. */
      opacity: {
        8: '0.08',
        12: '0.12',
        15: '0.15',
        18: '0.18',
        35: '0.35',
        45: '0.45',
        55: '0.55',
        65: '0.65',
        85: '0.85',
      },

      minWidth: { touch: '44px' },
      minHeight: { touch: '44px' },

      zIndex: {
        chrome: '20',
        popover: '40',
        scrim: '50',
        modal: '60',
        toast: '70',
      },
    },
  },
  plugins: [],
};
