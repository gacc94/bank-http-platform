import { defineConfig } from 'oxlint';

import rootConfig from '../../oxlint.config.ts';

const BASE_CONSUMER_PATTERNS = [
    {
        group: ['@bank-http/core', '@bank-http/core/*'],
        message: 'Consumer apps must import through @bank-http/react rather than @bank-http/core directly.',
    },
    {
        group: ['**/packages/*/src/**'],
        message: 'Always consume workspace libraries through their public package entry.',
    },
    {
        group: ['@angular/*', 'vue', 'vue/*'],
        message: 'The React consumer app cannot depend on other UI frameworks.',
    },
];

export default defineConfig({
    extends: [rootConfig],
    plugins: [...(rootConfig.plugins ?? []), 'react'],
    env: rootConfig.env,
    ignorePatterns: rootConfig.ignorePatterns,
    rules: {
        'react/react-in-jsx-scope': 'off',
    },
    overrides: [
        {
            files: ['src/main.tsx'],
            rules: {
                'import/no-unassigned-import': 'off',
            },
        },
        {
            files: ['src/**'],
            rules: {
                'no-restricted-imports': ['error', { patterns: BASE_CONSUMER_PATTERNS }],
            },
        },
        {
            files: ['src/domain/**'],
            rules: {
                'no-restricted-imports': [
                    'error',
                    {
                        patterns: [
                            ...BASE_CONSUMER_PATTERNS,
                            {
                                group: [
                                    'react',
                                    'react/*',
                                    'react-dom',
                                    'react-dom/*',
                                    '@bank/*',
                                    '@bank-http/*',
                                    '**/application/**',
                                    '**/infrastructure/**',
                                    '**/presentation/**',
                                ],
                                message:
                                    'Domain layer must remain pure TypeScript with zero framework or adapter dependencies.',
                            },
                        ],
                    },
                ],
            },
        },
        {
            files: ['src/application/**'],
            rules: {
                'no-restricted-imports': [
                    'error',
                    {
                        patterns: [
                            ...BASE_CONSUMER_PATTERNS,
                            {
                                group: [
                                    'react',
                                    'react/*',
                                    'react-dom',
                                    'react-dom/*',
                                    '@bank/*',
                                    '@bank-http/*',
                                    '**/infrastructure/**',
                                    '**/presentation/**',
                                ],
                                message:
                                    'Application use cases may only depend on domain ports/models, not React or infrastructure.',
                            },
                        ],
                    },
                ],
            },
        },
        {
            files: ['src/presentation/**'],
            rules: {
                'no-restricted-imports': [
                    'error',
                    {
                        patterns: [
                            ...BASE_CONSUMER_PATTERNS,
                            {
                                group: ['**/infrastructure/**'],
                                message:
                                    'Presentation components must call application use cases, never infrastructure directly.',
                            },
                        ],
                    },
                ],
            },
        },
    ],
});
