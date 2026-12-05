import { build } from 'esbuild';
await build({ entryPoints: ['tests/entry.ts'], bundle: true, platform: 'node', format: 'cjs', target: 'node18', external: ['obsidian'], outfile: '.test-build/plugin.cjs' });
