import { defineConfig } from 'oxlint';

import rootConfig from '../../oxlint.config.ts';

export default defineConfig({
    extends: [rootConfig],
    env: rootConfig.env,
    ignorePatterns: rootConfig.ignorePatterns,
    overrides: [
        {
            files: ['src/**'],
            rules: {
                'no-restricted-imports': [
                    'error',
                    {
                        patterns: [
                            {
                                group: ['react', 'react/*', 'react-dom', 'react-dom/*', 'vue', 'vue/*'],
                                message: 'The Angular adapter cannot depend on other UI frameworks.',
                            },
                            {
                                group: ['**/http-core/src/**', '../../http-core/**'],
                                message: 'Always consume @bank/http-core through its public package entry.',
                            },
                            {
                                group: ['./index', './index.*'],
                                message: 'Internal modules must not import from the package root barrel.',
                            },
                        ],
                    },
                ],
            },
        },
        {
            files: ['tests/setup.ts'],
            rules: {
                'import/no-unassigned-import': 'off',
            },
        },
    ],
});
