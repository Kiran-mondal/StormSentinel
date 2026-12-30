import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      // Local dev: forward API calls to the Flask backend (cd api && python index.py)
      '/data': 'http://127.0.0.1:5000',
      '/override': 'http://127.0.0.1:5000',
      '/rank': 'http://127.0.0.1:5000',
    },
  },
})
