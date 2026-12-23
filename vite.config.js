import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { viteSingleFile } from 'vite-plugin-singlefile'

// Everything is inlined into one index.html, so the build opens from disk or any static host.
export default defineConfig({
  plugins: [react(), viteSingleFile()],
  build: { target: 'esnext', assetsInlineLimit: 1e8, chunkSizeWarningLimit: 5000 },
})
