import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/index.js'],
  format: ['esm', 'cjs'],
  sourcemap: true,
  clean: true,
  // Bundled index.d.ts and index.d.cts generated from the JSDoc. JavaScript sources
  // are not type-checked; members marked @private are emitted without types.
  dts: {
    compilerOptions: {
      allowJs: true,
      checkJs: false,
      strict: true,
      skipLibCheck: true,
      lib: ['ES2022', 'DOM'],
      module: 'ESNext',
      moduleResolution: 'Bundler',
      types: [],
    },
  },
  target: 'es2020',
  outDir: 'dist',
});
