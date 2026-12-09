import { defineConfig } from 'oxlint';

import rootConfig from '../../oxlint.config.ts';

export default defineConfig({
    extends: [rootConfig],
    env: rootConfig.env,
    ignorePatterns: [...(rootConfig.ignorePatterns ?? []), '.angular/**'],
    overrides: [
        {
            files: ['src/**'],
            rules: {
                'no-restricted-imports': [
                    'error',
                    {
                        patterns: [
                            {
                                group: ['@bank/http-core', '@bank/http-core/*'],
                                message:
                                    'Consumer apps must import through @bank/http-angular rather than @bank/http-core directly.',
                            },
                            {
                                group: ['**/packages/*/src/**'],
                                message: 'Always consume workspace libraries through their public package entry.',
                            },
                            {
                                group: ['react', 'react/*', 'react-dom', 'react-dom/*', 'vue', 'vue/*'],
                                message: 'The Angular consumer app cannot depend on other UI frameworks.',
                            },
                        ],
                    },
                ],
            },
        },
    ],
});
