import { copyFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

import { defineConfig } from 'tsdown';

export default defineConfig({
    entry: {
        'ng-add/index': 'schematics/ng-add/index.ts',
    },
    format: ['cjs'],
    platform: 'node',
    target: 'node20',
    dts: false,
    sourcemap: false,
    clean: false,
    treeshake: true,
    outDir: 'dist/schematics',
    tsconfig: 'tsconfig.schematics.json',
    onSuccess() {
        const outRoot = join(import.meta.dirname, 'dist', 'schematics');
        const ngAddOut = join(outRoot, 'ng-add');
        mkdirSync(ngAddOut, { recursive: true });
        copyFileSync(join(import.meta.dirname, 'schematics', 'collection.json'), join(outRoot, 'collection.json'));
        copyFileSync(join(import.meta.dirname, 'schematics', 'ng-add', 'schema.json'), join(ngAddOut, 'schema.json'));
    },
});
