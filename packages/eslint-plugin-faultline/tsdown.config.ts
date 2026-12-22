import { defineConfig } from 'tsdown';
import { waitForSources } from '../../scripts/wait-for-sources.mjs';

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm'],
  dts: true,
  clean: true,
  plugins: [waitForSources()],
});
