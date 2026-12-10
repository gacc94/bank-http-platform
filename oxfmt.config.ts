import { defineConfig } from 'oxfmt';

export default defineConfig({
    tabWidth: 4,
    singleQuote: true,
    semi: true,
    printWidth: 120,
    trailingComma: 'all',
    endOfLine: 'lf',
    sortImports: true,
    ignorePatterns: [
        '**/dist/**',
        '**/coverage/**',
        '**/.nx/**',
        '.agents/**',
        '.claude/**',
        '.gemini/**',
        'pnpm-lock.yaml',
        '**/CHANGELOG.md',
    ],
    overrides: [],
});
