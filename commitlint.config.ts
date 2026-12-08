import { RuleConfigSeverity, type Plugin, type UserConfig } from '@commitlint/types';

export const COMMIT_TYPE_EMOJI = {
    feat: '✨',
    fix: '🐛',
    docs: '📝',
    style: '💄',
    refactor: '♻️',
    perf: '⚡️',
    test: '✅',
    build: '📦',
    ci: '👷',
    chore: '🔧',
    revert: '⏪',
} as const;

type CommitType = keyof typeof COMMIT_TYPE_EMOJI;

const COMMIT_TYPES = Object.keys(COMMIT_TYPE_EMOJI) as CommitType[];

const stripVariationSelector = (value: string): string => value.replaceAll('\uFE0F', '');

const emojiByTypePlugin: Plugin = {
    rules: {
        'type-emoji-match': (parsed) => {
            const type = parsed.type as CommitType | null;
            const subject = parsed.subject?.trim() ?? '';

            if (!type || !(type in COMMIT_TYPE_EMOJI)) {
                return [true];
            }

            const expectedEmoji = COMMIT_TYPE_EMOJI[type];
            const normalizedExpected = stripVariationSelector(expectedEmoji);
            const normalizedSubject = stripVariationSelector(subject);

            const hasValidPrefix =
                normalizedSubject.startsWith(`${normalizedExpected} `) &&
                normalizedSubject.slice(normalizedExpected.length).trim().length > 0;

            return [
                hasValidPrefix,
                `Commit of type "${type}" must start its subject with "${expectedEmoji} " followed by a description (e.g. "${type}: ${expectedEmoji} <description>")`,
            ];
        },
    },
};

export default {
    extends: ['@commitlint/config-conventional'],
    plugins: [emojiByTypePlugin],
    rules: {
        'type-enum': [RuleConfigSeverity.Error, 'always', COMMIT_TYPES],
        'type-emoji-match': [RuleConfigSeverity.Error, 'always'],
        'subject-max-length': [RuleConfigSeverity.Error, 'always', 100],
        'body-max-line-length': [RuleConfigSeverity.Disabled],
    },
} satisfies UserConfig;
