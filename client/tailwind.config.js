export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: {
        plum: '#3B1538',
        wine: '#5A1846',
        crimson: '#D91E48',
        rose: '#E62E5C',
        tangerine: '#F26419',
        amberglow: '#F7941D'
      },
      fontFamily: {
        sans: [
          'Manrope',
          'ui-sans-serif',
          'system-ui',
          '-apple-system',
          'Segoe UI',
          'Roboto',
          'Helvetica Neue',
          'Arial',
          'sans-serif'
        ],
        display: ['"Space Grotesk"', 'Manrope', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        script: ['"Great Vibes"', '"Allura"', 'cursive']
      },
      boxShadow: {
        glow: '0 0 40px rgba(255, 196, 110, 0.35)',
        alert: '0 24px 60px rgba(90, 8, 24, 0.45)'
      }
    }
  },
  plugins: []
};
