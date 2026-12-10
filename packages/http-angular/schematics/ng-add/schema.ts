export interface NgAddSchema {
    /** Target project name inside `angular.json`. Defaults to the default application project. */
    readonly project?: string;
    /** Base URL configured in `provideHttpPlatform({ baseUrl })`. */
    readonly baseUrl?: string;
    /** Default per-attempt timeout in milliseconds. */
    readonly timeoutMs?: number;
    /** When `true`, also registers `withHttpRetry({ maxAttempts: 2, baseDelayMs: 300 })`. */
    readonly withRetry?: boolean;
}
