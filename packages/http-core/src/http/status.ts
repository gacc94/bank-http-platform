/**
 * Internal HTTP status constants and range predicates used within `@bank-http/core`.
 *
 * Intentionally kept internal (not re-exported on the public barrel) to avoid
 * naming collisions with `@angular/common/http`'s `HttpStatusCode` or NestJS's
 * `HttpStatus`, and because `HttpError.status` / `HttpResponse.status` remain
 * open `number` values to accommodate proxy/WAF statuses (e.g. 423, 451, 520).
 */
export const HTTP_STATUS = {
    NO_CONTENT: 204,
    RESET_CONTENT: 205,
    BAD_REQUEST: 400,
    UNAUTHORIZED: 401,
    FORBIDDEN: 403,
    REQUEST_TIMEOUT: 408,
    UNPROCESSABLE_ENTITY: 422,
    TOO_MANY_REQUESTS: 429,
    INTERNAL_SERVER_ERROR: 500,
    NOT_IMPLEMENTED: 501,
    BAD_GATEWAY: 502,
    SERVICE_UNAVAILABLE: 503,
    GATEWAY_TIMEOUT: 504,
} as const;

export const isValidHttpStatus = (status: number): boolean => Number.isInteger(status) && status >= 100;

export const isSuccessStatus = (status: number): boolean => status >= 200 && status < 300;

export const isServerErrorStatus = (status: number): boolean => status >= 500;
