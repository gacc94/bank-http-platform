import { defineConfig } from 'oxlint';

export default defineConfig({
    plugins: ['typescript', 'import', 'unicorn', 'oxc', 'promise'],
    categories: {
        correctness: 'error',
        suspicious: 'warn',
    },
    env: {
        browser: true,
        es2024: true,
        node: true,
    },
    rules: {
        'no-debugger': 'error',
        'typescript/no-explicit-any': 'error',
        'typescript/consistent-type-imports': [
            'error',
            {
                prefer: 'type-imports',
                fixStyle: 'inline-type-imports',
            },
        ],
        'unicorn/no-null': 'off',
    },
    ignorePatterns: [
        '**/dist/**',
        '**/coverage/**',
        '**/.nx/**',
        '.agents/**',
        '.claude/**',
        '.gemini/**',
        'node_modules/**',
    ],
    overrides: [
        {
            files: ['**/*.spec.ts', '**/*.test.ts', '**/*.test.tsx'],
            plugins: ['vitest'],
        },
    ],
});
