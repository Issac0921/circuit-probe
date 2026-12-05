import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { viteSingleFile } from 'vite-plugin-singlefile'
import { defineConfig } from 'vitest/config'

export default defineConfig(({ mode }) => {
  const isWebBuild = mode === 'web'
  return {
    base: './',
    plugins: isWebBuild ? [react(), tailwindcss()] : [react(), tailwindcss(), viteSingleFile()],
    build: isWebBuild
      ? {
          outDir: 'dist-web',
          rollupOptions: {
            output: {
              manualChunks(id) {
                if (id.includes('pdfjs-dist')) return 'vendor-pdf'
                if (id.includes('src/vendor/cjs')) return 'vendor-cjs'
              },
            },
          },
        }
      : undefined,
    test: {
      environment: 'node',
      include: ['src/**/*.test.ts'],
      exclude: ['src/vendor/**', 'node_modules/**'],
    },
  }
})
