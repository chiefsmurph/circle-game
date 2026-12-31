import { defineConfig } from 'vite';
// Relative base: the page works at / and at /circleclash/ (the sub-path it is served under).
export default defineConfig({ root: 'client', base: './', build: { outDir: '../dist/client', emptyOutDir: true, target: 'es2022' } });
