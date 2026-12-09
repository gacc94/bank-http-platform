import { defineConfig } from 'oxlint';

import rootConfig from '../../oxlint.config.ts';

const BASE_CONSUMER_PATTERNS = [
    {
        group: ['@bank-http/core', '@bank-http/core/*'],
        message: 'Consumer apps must import through @bank-http/angular rather than @bank-http/core directly.',
    },
    {
        group: ['**/packages/*/src/**'],
        message: 'Always consume workspace libraries through their public package entry.',
    },
    {
        group: ['react', 'react/*', 'react-dom', 'react-dom/*', 'vue', 'vue/*'],
        message: 'The Angular consumer app cannot depend on other UI frameworks.',
    },
];

export default defineConfig({
    extends: [rootConfig],
    env: rootConfig.env,
    ignorePatterns: [...(rootConfig.ignorePatterns ?? []), '.angular/**'],
    overrides: [
        {
            files: ['src/**'],
            rules: {
                'no-restricted-imports': ['error', { patterns: BASE_CONSUMER_PATTERNS }],
            },
        },
        {
            files: ['src/app/domain/**'],
            rules: {
                'no-restricted-imports': [
                    'error',
                    {
                        patterns: [
                            ...BASE_CONSUMER_PATTERNS,
                            {
                                group: [
                                    '@angular/*',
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
            files: ['src/app/application/**'],
            rules: {
                'no-restricted-imports': [
                    'error',
                    {
                        patterns: [
                            ...BASE_CONSUMER_PATTERNS,
                            {
                                group: ['@bank/*', '@bank-http/*', '**/infrastructure/**', '**/presentation/**'],
                                message:
                                    'Application use cases may only depend on domain ports/models, not infrastructure or UI.',
                            },
                        ],
                    },
                ],
            },
        },
        {
            files: ['src/app/presentation/**'],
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
