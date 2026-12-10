import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const workspaceRoot = resolve(import.meta.dirname, '..');
const packagesDir = join(workspaceRoot, 'packages');
const outDir = resolve(workspaceRoot, process.argv[2] ?? 'dist-packages');

const REQUIRED_TARBALL_ENTRIES = [
    'package/package.json',
    'package/README.md',
    'package/LICENSE',
    'package/dist/index.js',
    'package/dist/index.cjs',
    'package/dist/index.d.ts',
    'package/dist/index.d.cts',
];

const FORBIDDEN_PATTERNS = [
    /^package\/src\//,
    /^package\/schematics\//,
    /^package\/tests\//,
    /\.test\.tsx?$/,
    /\.spec\.tsx?$/,
    /^package\/\.env/,
];

function formatKb(bytes) {
    return `${(bytes / 1024).toFixed(1)} kB`;
}

mkdirSync(outDir, { recursive: true });

const packageFolders = readdirSync(packagesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .toSorted();

const packed = [];

for (const folder of packageFolders) {
    const pkgDir = join(packagesDir, folder);
    const pkgJson = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'));

    if (pkgJson.private === true) {
        continue;
    }

    console.log(`Packing ${pkgJson.name}@${pkgJson.version} (${folder})...`);
    const packOutput = execFileSync('pnpm', ['pack', '--pack-destination', outDir], {
        cwd: pkgDir,
        encoding: 'utf8',
    }).trim();

    const tarballPath = packOutput
        .split('\n')
        .map((line) => line.trim())
        .findLast((line) => line.endsWith('.tgz'));

    if (!tarballPath) {
        throw new Error(`Could not determine generated .tgz path for ${pkgJson.name}`);
    }

    const entries = execFileSync('tar', ['-tzf', tarballPath], { encoding: 'utf8' })
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean);

    const requiredEntries = [...REQUIRED_TARBALL_ENTRIES];
    if (pkgJson.schematics) {
        requiredEntries.push(
            'package/dist/schematics/collection.json',
            'package/dist/schematics/ng-add/index.cjs',
            'package/dist/schematics/ng-add/schema.json',
        );
    }

    const missing = requiredEntries.filter((required) => !entries.includes(required));
    if (missing.length > 0) {
        throw new Error(`Tarball for ${pkgJson.name} is missing required files: ${missing.join(', ')}`);
    }

    const forbidden = entries.filter((entry) => FORBIDDEN_PATTERNS.some((pattern) => pattern.test(entry)));
    if (forbidden.length > 0) {
        throw new Error(`Tarball for ${pkgJson.name} contains forbidden files: ${forbidden.join(', ')}`);
    }

    const sizeBytes = statSync(tarballPath).size;
    const tarballName = tarballPath.split('/').at(-1) ?? tarballPath;
    packed.push({
        name: pkgJson.name,
        version: pkgJson.version,
        tarballName,
        fileCount: entries.length,
        size: formatKb(sizeBytes),
    });
}

if (packed.length === 0) {
    throw new Error('No publishable packages found under packages/*');
}

const markdownLines = [
    '### Distributable Packages (`.tgz`)',
    '',
    '| Package | Version | Tarball | Files | Size |',
    '|---|---|---|---:|---:|',
    ...packed.map(
        (pkg) => `| \`${pkg.name}\` | \`${pkg.version}\` | \`${pkg.tarballName}\` | ${pkg.fileCount} | ${pkg.size} |`,
    ),
    '',
];

console.log(`\n${markdownLines.join('\n')}`);

if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${markdownLines.join('\n')}\n`);
}
