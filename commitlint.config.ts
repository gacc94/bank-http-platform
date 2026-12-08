import { RuleConfigSeverity, type UserConfig } from '@commitlint/types';

export default {
    extends: ['@commitlint/config-conventional'],
    rules: {
        'type-enum': [
            RuleConfigSeverity.Error,
            'always',
            [
                'build',
                'chore',
                'ci',
                'docs',
                'feat',
                'fix',
                'perf',
                'refactor',
                'revert',
                'style',
                'test',
            ],
        ],
        'subject-max-length': [RuleConfigSeverity.Error, 'always', 100],
        'body-max-line-length': [RuleConfigSeverity.Disabled],
    },
} satisfies UserConfig;
