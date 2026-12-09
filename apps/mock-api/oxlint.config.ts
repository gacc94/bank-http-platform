import { defineConfig } from 'oxlint';

import rootConfig from '../../oxlint.config.ts';

export default defineConfig({
    extends: [rootConfig],
    env: {
        node: true,
        es2024: true,
    },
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
                                group: ['@angular/*', 'react', 'react/*', 'react-dom', 'react-dom/*'],
                                message: 'The mock API must remain strictly backend-only.',
                            },
                        ],
                    },
                ],
            },
        },
    ],
});
