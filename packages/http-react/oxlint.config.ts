import { defineConfig } from 'oxlint';

import rootConfig from '../../oxlint.config.ts';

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
            files: ['src/**'],
            rules: {
                'no-restricted-imports': [
                    'error',
                    {
                        patterns: [
                            {
                                group: ['@angular/*', 'vue', 'vue/*'],
                                message: 'The React adapter cannot depend on other UI frameworks.',
                            },
                            {
                                group: ['**/http-core/src/**', '../../http-core/**'],
                                message: 'Always consume @bank-http/core through its public package entry.',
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
    ],
});
