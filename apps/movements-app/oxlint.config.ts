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
            files: ['src/main.tsx'],
            rules: {
                'import/no-unassigned-import': 'off',
            },
        },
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
                                    'Consumer apps must import through @bank/http-react rather than @bank/http-core directly.',
                            },
                            {
                                group: ['**/packages/*/src/**'],
                                message: 'Always consume workspace libraries through their public package entry.',
                            },
                            {
                                group: ['@angular/*', 'vue', 'vue/*'],
                                message: 'The React consumer app cannot depend on other UI frameworks.',
                            },
                        ],
                    },
                ],
            },
        },
    ],
});
