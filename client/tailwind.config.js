export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: {
        night: '#090D16',
        panel: '#111827',
        abyss: '#050810',
        brand: '#10B981',
        danger: '#EF4444'
      },
      fontFamily: {
        sans: [
          'ui-sans-serif',
          'system-ui',
          '-apple-system',
          'Segoe UI',
          'Roboto',
          'Helvetica Neue',
          'Arial',
          'sans-serif'
        ]
      },
      boxShadow: {
        safe: '0 0 40px rgba(16, 185, 129, 0.12)',
        alert: '0 0 40px rgba(239, 68, 68, 0.16)'
      }
    }
  },
  plugins: []
};