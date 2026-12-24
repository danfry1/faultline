import { defineConfig } from 'tsdown';

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm', 'cjs'],
  dts: true,
  clean: true,
  // Keeps the `.js` names that package.json points at
  fixedExtension: false,
  // Short names for shared code would show up in editors and compiler messages, as in `i<"User.NotFound">`
  outputOptions: { minifyInternalExports: false },
});
