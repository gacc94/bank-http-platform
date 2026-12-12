/**
 * Standard Schema v1 specification interface (https://standardschema.dev).
 *
 * Structurally inlined per the official specification recommendation so
 * `@bank-http/core` keeps zero runtime dependencies while interoperating with
 * Zod (3.24+ / v4), Valibot (v1+), ArkType (v2+), and Effect
 * (`Schema.standardSchemaV1(schema)`).
 */
export interface StandardSchemaV1<Input = unknown, Output = Input> {
    /** The Standard Schema properties. */
    readonly '~standard': StandardSchemaV1.Props<Input, Output>;
}

export declare namespace StandardSchemaV1 {
    /** The Standard Schema properties interface. */
    export interface Props<Input = unknown, Output = Input> {
        /** The version number of the standard. */
        readonly version: 1;
        /** The vendor name of the schema library. */
        readonly vendor: string;
        /** Validates unknown input values. */
        readonly validate: (
            value: unknown,
            options?: StandardSchemaV1.Options | undefined,
        ) => Result<Output> | Promise<Result<Output>>;
        /** Inferred types associated with the schema. */
        readonly types?: Types<Input, Output> | undefined;
    }

    /** The options interface of the validate function (Standard Schema v1.1+). */
    export interface Options {
        /** Explicit support for additional vendor-specific parameters, if needed. */
        readonly libraryOptions?: Record<string, unknown> | undefined;
    }

    /** The result interface of the validate function. */
    export type Result<Output> = SuccessResult<Output> | FailureResult;

    /** The result interface if validation succeeds. */
    export interface SuccessResult<Output> {
        /** The typed output value. */
        readonly value: Output;
        /** The non-existent issues. */
        readonly issues?: undefined;
    }

    /** The result interface if validation fails. */
    export interface FailureResult {
        /** The issues of failed validation. */
        readonly issues: ReadonlyArray<Issue>;
    }

    /** The issue interface of the failure output. */
    export interface Issue {
        /** The error message of the issue. */
        readonly message: string;
        /** The path of the issue, if any. */
        readonly path?: ReadonlyArray<PropertyKey | PathSegment> | undefined;
    }

    /** The path segment interface of the issue. */
    export interface PathSegment {
        /** The key representing a path segment. */
        readonly key: PropertyKey;
    }

    /** The Standard Schema types interface. */
    export interface Types<Input = unknown, Output = Input> {
        /** The input type of the schema. */
        readonly input: Input;
        /** The output type of the schema. */
        readonly output: Output;
    }

    /** Infers the input type of a Standard Schema. */
    export type InferInput<Schema extends StandardSchemaV1> = NonNullable<Schema['~standard']['types']>['input'];

    /** Infers the output type of a Standard Schema. */
    export type InferOutput<Schema extends StandardSchemaV1> = NonNullable<Schema['~standard']['types']>['output'];
}

/**
 * Plain synchronous mapper/validator function excluded from matching callable
 * Standard Schema implementations (such as ArkType), ensuring TypeScript always
 * infers `TData` from `StandardSchemaV1`'s output type rather than a callable
 * schema's union return type (e.g. `T | ArkErrors`).
 */
export type ResponseParserFn<TData = unknown> = ((raw: unknown) => TData) & {
    readonly '~standard'?: never;
};

/**
 * Synchronous response parser accepted by `ApiClient`, `PlatformClient`, and
 * framework adapters. Supports either a Standard Schema v1 instance (Zod 3.24+ /
 * v4, Valibot v1+, ArkType v2+, Effect via `Schema.standardSchemaV1(schema)`)
 * or a plain mapper/validator function `(raw: unknown) => TData`.
 */
export type ResponseParser<TData = unknown> = StandardSchemaV1<unknown, TData> | ResponseParserFn<TData>;

/**
 * Error thrown internally when a Standard Schema v1 validation returns
 * `{ issues }`. Preserves raw `issues` for debugging on `HttpError.cause`
 * without copying potentially sensitive issue messages or paths into
 * user-facing `HttpError.message` or `HttpError.reason`.
 */
export class StandardSchemaValidationError extends Error {
    readonly issues: readonly StandardSchemaV1.Issue[];

    constructor(issues: readonly StandardSchemaV1.Issue[]) {
        super('Standard Schema validation failed');
        this.name = 'StandardSchemaValidationError';
        this.issues = issues;
    }
}

/**
 * Runtime type guard identifying Standard Schema v1 objects and callable
 * schemas (such as ArkType, where `typeof schema === 'function'`).
 */
export function isStandardSchema<TOutput = unknown>(value: unknown): value is StandardSchemaV1<unknown, TOutput> {
    if ((typeof value !== 'object' || value === null) && typeof value !== 'function') {
        return false;
    }
    if (!('~standard' in value)) {
        return false;
    }
    const props = (value as { readonly '~standard'?: unknown })['~standard'];
    return (
        typeof props === 'object' &&
        props !== null &&
        (props as { readonly version?: unknown }).version === 1 &&
        typeof (props as { readonly validate?: unknown }).validate === 'function'
    );
}

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
    return (
        ((typeof value === 'object' && value !== null) || typeof value === 'function') &&
        typeof (value as { readonly then?: unknown }).then === 'function'
    );
}

/**
 * Executes a `ResponseParser` synchronously against a raw decoded response
 * payload.
 *
 * Always checks `isStandardSchema(parser)` **before** plain function invocation
 * so callable schemas (such as ArkType, which return error objects instead of
 * throwing when called directly) are validated via `'~standard'.validate`.
 *
 * Asynchronous Standard Schema results (`PromiseLike`) are rejected synchronously
 * (attaching a no-op rejection handler to avoid unhandled promise rejections) so
 * `ApiClient.request()`, `PlatformClient.mutation()`, and synchronous reactive
 * snapshots (`ParsedResourceView.getSnapshot()`) behave consistently.
 */
export function executeResponseParser<TData>(parser: ResponseParser<TData>, raw: unknown): TData {
    if (isStandardSchema<TData>(parser)) {
        const result = parser['~standard'].validate(raw);
        if (isPromiseLike(result)) {
            try {
                result.then(undefined, () => {});
            } catch {
                // Ignore synchronous errors thrown by a misbehaving custom thenable.
            }
            throw new TypeError('Async Standard Schema validation is not supported in synchronous response parsing.');
        }
        if (result.issues) {
            throw new StandardSchemaValidationError(result.issues);
        }
        return result.value;
    }

    return parser(raw);
}
