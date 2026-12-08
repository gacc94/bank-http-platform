import { defineConfig } from 'oxlint';

export default defineConfig({
    plugins: ['typescript', 'import', 'unicorn', 'oxc'],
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
            files: ['packages/http-core/src/**', 'packages/http-client/src/core/**'],
            rules: {
                'no-restricted-imports': [
                    'error',
                    {
                        patterns: [
                            {
                                group: [
                                    '@angular/*',
                                    'react',
                                    'react/*',
                                    'react-dom',
                                    'react-dom/*',
                                    'vue',
                                    'vue/*',
                                ],
                                message: 'The HTTP core must remain 100% framework-agnostic.',
                            },
                        ],
                    },
                ],
            },
        },
        {
            files: ['packages/http-angular/src/**'],
            rules: {
                'no-restricted-imports': [
                    'error',
                    {
                        patterns: [
                            {
                                group: [
                                    'react',
                                    'react/*',
                                    'react-dom',
                                    'react-dom/*',
                                    'vue',
                                    'vue/*',
                                ],
                                message:
                                    'The Angular adapter cannot depend on other UI frameworks.',
                            },
                        ],
                    },
                ],
            },
        },
        {
            files: ['packages/http-react/src/**', '**/*.tsx'],
            plugins: ['react'],
            rules: {
                'no-restricted-imports': [
                    'error',
                    {
                        patterns: [
                            {
                                group: ['@angular/*', 'vue', 'vue/*'],
                                message: 'React packages cannot depend on Angular or Vue.',
                            },
                        ],
                    },
                ],
            },
        },
        {
            files: ['**/*.spec.ts', '**/*.test.ts', '**/*.test.tsx'],
            plugins: ['vitest'],
        },
    ],
});
