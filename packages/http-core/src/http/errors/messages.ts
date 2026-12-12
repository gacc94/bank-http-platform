import { isServerErrorStatus } from '../status';

const MAX_PLAIN_ERROR_MESSAGE_LENGTH = 200;
const MARKUP_PREFIX_RE = /^\s*<[!a-z?/]/i;

export interface ExtractErrorMessageOptions {
    /**
     * When `true`, allows extracting sanitized messages from `5xx` server responses.
     * Defaults to `false` so internal server diagnostics (e.g. SQL errors or stack
     * traces) never leak into user-facing `error.message` (the raw payload stays in
     * `error.details`).
     */
    readonly exposeServerMessages?: boolean;
}

function sanitizeErrorMessageText(value: string): string | undefined {
    const trimmed = value.trim();
    if (trimmed.length === 0 || MARKUP_PREFIX_RE.test(trimmed)) {
        return undefined;
    }
    return trimmed.length > MAX_PLAIN_ERROR_MESSAGE_LENGTH
        ? `${trimmed.slice(0, MAX_PLAIN_ERROR_MESSAGE_LENGTH)}…`
        : trimmed;
}

/**
 * Extracts a safe, human-readable error message from common REST error envelopes
 * (including RFC 7807 Problem Details `detail`/`title` and `{ message }`).
 *
 * Security hardening:
 * - For `5xx` responses, returns a generic status message by default unless
 *   `options.exposeServerMessages` is `true`, preventing internal backend errors
 *   (e.g. SQL errors or stack traces) from leaking into UI messages.
 * - For `4xx` responses (or when `exposeServerMessages` is enabled), rejects
 *   HTML/XML markup and truncates text to 200 characters (the full raw payload
 *   always remains available in `error.details`).
 */
export function extractErrorMessage(
    payload: unknown,
    status: number,
    contentType?: string | null,
    options?: ExtractErrorMessageOptions,
): string {
    if (isServerErrorStatus(status) && options?.exposeServerMessages !== true) {
        return `HTTP request failed with status ${status}`;
    }

    if (typeof payload === 'string') {
        const isPlainTextAllowed =
            contentType === undefined || contentType === null || contentType.toLowerCase().includes('text/plain');

        if (isPlainTextAllowed) {
            const sanitized = sanitizeErrorMessageText(payload);
            if (sanitized) {
                return sanitized;
            }
        }

        return `HTTP request failed with status ${status}`;
    }

    if (typeof payload === 'object' && payload !== null) {
        const record = payload as Record<string, unknown>;
        for (const field of ['message', 'detail', 'error', 'title']) {
            const value = record[field];
            if (typeof value === 'string') {
                const sanitized = sanitizeErrorMessageText(value);
                if (sanitized) {
                    return sanitized;
                }
            }
        }
    }

    return `HTTP request failed with status ${status}`;
}
