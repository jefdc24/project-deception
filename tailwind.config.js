/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        void: '#05070b',
        abyss: '#090d16',
        navy: { 800: '#0d1424', 700: '#121b30', 600: '#1a2540', 500: '#243256' },
        signal: { red: '#e5484d', redDim: '#7a1f24', blue: '#3e8bff', blueDim: '#173a6e' },
        ink: { 100: '#e8ecf4', 300: '#a9b3c7', 500: '#6b7790', 700: '#3a445a' },
        ok: '#3ecf8e',
        warn: '#f5b041',
      },
      fontFamily: {
        display: ['"Chakra Petch"', 'system-ui', 'sans-serif'],
        sans: ['Inter', 'system-ui', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'monospace'],
      },
      letterSpacing: { ultra: '0.32em' },
    },
  },
  plugins: [],
};
