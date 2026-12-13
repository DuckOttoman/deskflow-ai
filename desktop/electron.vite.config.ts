import { defineConfig } from 'electron-vite'

export default defineConfig({
  main: { build:{ rollupOptions:{
    input:{index:'src/main/index.ts',sandbox:'src/main/sandbox.ts'},
    output:{entryFileNames:'[name].js'}
  } } },
  preload: {},
  renderer: {
    build: { rollupOptions: { output: { entryFileNames: 'desktop.js', assetFileNames: '[name][extname]' } } }
  }
})
