import react from '@vitejs/plugin-react'
import { resolve } from 'node:path'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react()],
  build: {
    rollupOptions: {
      input: [resolve(import.meta.dirname, 'index.html'), resolve(import.meta.dirname, 'about.html')],
    },
  },
  server: {
    port: 5173,
    strictPort: true,
    proxy: { '/api': process.env.PLYFINITY_API_URL || 'http://127.0.0.1:8080' },
  },
})
