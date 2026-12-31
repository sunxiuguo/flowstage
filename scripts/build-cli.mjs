import { build } from 'esbuild';
import { chmodSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const root = process.cwd();
mkdirSync(resolve(root, 'cli'), { recursive: true });

await Promise.all([
  build({
    entryPoints: [resolve(root, 'src/cli/flowstage.ts')],
    outfile: resolve(root, 'cli/flowstage.mjs'),
    bundle: true,
    platform: 'node',
    target: 'node20',
    format: 'esm',
    banner: {
      js: '#!/usr/bin/env node',
    },
    minify: false,
  }),
  build({
    entryPoints: [resolve(root, 'src/cli/github-action.ts')],
    outfile: resolve(root, 'cli/github-action.mjs'),
    bundle: true,
    platform: 'node',
    target: 'node20',
    format: 'esm',
    minify: false,
  }),
]);

chmodSync(resolve(root, 'cli/flowstage.mjs'), 0o755);
console.log('Built cli/flowstage.mjs and cli/github-action.mjs');
