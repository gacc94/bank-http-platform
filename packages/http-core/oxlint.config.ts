import { defineConfig } from 'oxlint';

import rootConfig from '../../oxlint.config.ts';

const FRAMEWORK_AGNOSTIC_CORE_PATTERN = {
    group: ['@angular/*', 'react', 'react/*', 'react-dom', 'react-dom/*', 'vue', 'vue/*'],
    message: 'The HTTP core must remain 100% framework-agnostic.',
};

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
                        patterns: [FRAMEWORK_AGNOSTIC_CORE_PATTERN],
                    },
                ],
            },
        },
        {
            files: ['src/primitives/**'],
            rules: {
                'no-restricted-imports': [
                    'error',
                    {
                        patterns: [
                            FRAMEWORK_AGNOSTIC_CORE_PATTERN,
                            {
                                group: ['../utils/*', '../http/*', '../state/*', '../index', '../index.*'],
                                message: 'Primitives must have zero dependencies on other http-core layers.',
                            },
                        ],
                    },
                ],
            },
        },
        {
            files: ['src/utils/**'],
            rules: {
                'no-restricted-imports': [
                    'error',
                    {
                        patterns: [
                            FRAMEWORK_AGNOSTIC_CORE_PATTERN,
                            {
                                group: ['../primitives/*', '../http/*', '../state/*', '../index', '../index.*'],
                                message: 'Utils must be pure helpers without dependencies on other http-core layers.',
                            },
                        ],
                    },
                ],
            },
        },
        {
            files: ['src/http/**'],
            rules: {
                'no-restricted-imports': [
                    'error',
                    {
                        patterns: [
                            FRAMEWORK_AGNOSTIC_CORE_PATTERN,
                            {
                                group: ['../state/*', '../index', '../index.*'],
                                message:
                                    'The http layer cannot depend on state or the root barrel (unidirectional layering).',
                            },
                        ],
                    },
                ],
            },
        },
        {
            files: ['src/state/**'],
            rules: {
                'no-restricted-imports': [
                    'error',
                    {
                        patterns: [
                            FRAMEWORK_AGNOSTIC_CORE_PATTERN,
                            {
                                group: ['../index', '../index.*'],
                                message: 'Internal layers must not import from the root barrel.',
                            },
                        ],
                    },
                ],
            },
        },
    ],
});
