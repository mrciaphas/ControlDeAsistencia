/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./docs/**/*.{html,js}'],
  theme: {
    extend: {
      colors: {
        ink: '#14231B',
        forest: '#0B3B2A',
        forest2: '#0E4A36',
        leaf: '#157A46',
        leaf2: '#0F5F36',
        gold: '#F0B242',
        canvas: '#F6F4EE',
        line: '#E6E1D6',
        muted: '#6C7268',
        danger: '#B3442F',
        amber: '#A96A12',
        teal: '#0F6F68',
        mint: '#E6F3EA',
        steel: '#3E5F7E'
      },
      fontFamily: {
        display: ['"Space Grotesk"', 'sans-serif'],
        body: ['"IBM Plex Sans"', 'sans-serif'],
        mono: ['ui-monospace', 'SFMono-Regular', 'Consolas', 'monospace']
      },
      boxShadow: {
        card: '0 1px 2px rgba(11,59,42,.04), 0 8px 24px -12px rgba(11,59,42,.12)',
        lift: '0 18px 40px -20px rgba(11,59,42,.35)'
      },
      borderRadius: {
        '4xl': '2rem'
      }
    }
  },
  plugins: []
};
