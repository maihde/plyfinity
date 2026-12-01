import react from '@vitejs/plugin-react'
import { resolve } from 'node:path'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react()],
  optimizeDeps: { include: ['ajv'] },
  build: {
    rollupOptions: {
      input: ['index.html', 'about.html', 'neat-french-cleat.html'].map(page => resolve(import.meta.dirname, page)),
    },
  },
  server: {
    port: 5173,
    strictPort: true,
    watch: { ignored: ['**/.local/**', '**/test-results/**'] },
    proxy: { '/api': process.env.PLYFINITY_API_URL || 'http://127.0.0.1:8080' },
  },
})
