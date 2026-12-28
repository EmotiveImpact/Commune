import { defineConfig } from 'vite';
import { resolve } from 'node:path';
import legacy from './vite.config';
// Reuse story generation so all existing /s/<id> links remain valid.
// The operator calculator. Its prices are suggested, not agreed: keep it off
// until the owner approves them (src/green/operator-price.ts).
const operatorPrices = process.env.OPERATOR_PRICES === '1';
export default defineConfig({
  define: { __OPERATOR_PRICES__: JSON.stringify(operatorPrices) },
  plugins: legacy.plugins,
  resolve: legacy.resolve,
  base: '/',
  build: {
    outDir: 'dist', emptyOutDir: true,
    rollupOptions: { input: Object.fromEntries(
      ['index', 'how-it-works', 'life-together', 'pricing', 'about', 'journal', 'story']
        .map(name => [name, resolve(__dirname, `${name}.html`)])
    ) }
  }
});
