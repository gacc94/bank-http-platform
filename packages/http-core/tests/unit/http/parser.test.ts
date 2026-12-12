import { describe, expect, expectTypeOf, it, vi } from 'vitest';

import {
    HttpError,
    StandardSchemaValidationError,
    createApiClient,
    createPlatformClient,
    executeResponseParser,
    isHttpError,
    isStandardSchema,
    type HttpResponse,
    type HttpTransport,
    type Mutation,
    type NormalizedRequest,
    type RawResponse,
    type Resource,
    type StandardSchemaV1,
} from '../../../src/index';

interface Account {
    readonly id: string;
    readonly openedAt: Date;
}

interface ArkErrors {
    readonly summary: string;
    readonly problems: readonly string[];
}

type ArkTypeMockSchema<TInput, TOutput> = ((data: unknown) => TOutput | ArkErrors) & StandardSchemaV1<TInput, TOutput>;

function createObjectSchema<TInput, TOutput>(
    vendor: string,
    validate: (value: unknown) => StandardSchemaV1.Result<TOutput>,
): StandardSchemaV1<TInput, TOutput> {
    return {
        '~standard': {
            version: 1,
            vendor,
            validate,
        },
    };
}

function createArkTypeMockSchema<TInput, TOutput>(
    validate: (value: unknown) => StandardSchemaV1.Result<TOutput>,
): ArkTypeMockSchema<TInput, TOutput> {
    const callable = ((data: unknown): TOutput | ArkErrors => {
        const result = validate(data);
        if (result.issues) {
            return {
                summary: result.issues.map((issue) => issue.message).join('; '),
                problems: result.issues.map((issue) => issue.message),
            };
        }
        return result.value;
    }) as ArkTypeMockSchema<TInput, TOutput>;

    Object.defineProperty(callable, '~standard', {
        value: {
            version: 1,
            vendor: 'arktype',
            validate,
        } satisfies StandardSchemaV1.Props<TInput, TOutput>,
        enumerable: true,
    });

    return callable;
}

function createAsyncSchema<TOutput>(
    validate: (value: unknown) => Promise<StandardSchemaV1.Result<TOutput>>,
): StandardSchemaV1<unknown, TOutput> {
    return {
        '~standard': {
            version: 1,
            vendor: 'zod',
            validate,
        },
    };
}

const identityParser = (raw: unknown) => raw;
const uppercaseMapper = (raw: unknown) => ({ normalized: String(raw).toUpperCase() });
const rejectingAsyncFnParser = () => Promise.reject(new Error('async fn boom'));

const okTransport = (data: unknown, status = 200): HttpTransport => ({
    send: vi.fn<(req: NormalizedRequest) => Promise<RawResponse>>().mockResolvedValue({
        status,
        ok: true,
        headers: new Headers({ 'x-request-id': 'srv-parse-1' }),
        data,
    }),
});

describe('Standard Schema v1 response parsing', () => {
    it('detects object and callable Standard Schema v1 instances while rejecting non-schemas', () => {
        const zodMock = createObjectSchema<string, string>('zod', (value) => ({ value: String(value) }));
        const arkMock = createArkTypeMockSchema<string, string>((value) => ({ value: String(value) }));
        const futureVersion = { '~standard': { version: 2, vendor: 'future', validate: () => ({ value: 1 }) } };

        const detections = {
            zodMock: isStandardSchema(zodMock),
            arkMock: isStandardSchema(arkMock),
            plainFn: isStandardSchema(identityParser),
            futureVersion: isStandardSchema(futureVersion),
            nullValue: isStandardSchema(null),
            primitive: isStandardSchema('not-a-schema'),
        };

        expect(detections).toEqual({
            zodMock: true,
            arkMock: true,
            plainFn: false,
            futureVersion: false,
            nullValue: false,
            primitive: false,
        });
    });

    it('returns transformed result.value rather than raw input for object schemas (Zod/Valibot style)', () => {
        const accountSchema = createObjectSchema<{ id: string; openedAt: string }, Account>('zod', (value) => {
            const input = value as { id?: unknown; openedAt?: unknown };
            if (typeof input?.id !== 'string' || typeof input?.openedAt !== 'string') {
                return { issues: [{ message: 'Invalid account payload' }] };
            }
            return {
                value: {
                    id: input.id.trim(),
                    openedAt: new Date(input.openedAt),
                },
            };
        });
        const raw = { id: '  acc-42  ', openedAt: '2026-01-15T10:00:00.000Z' };

        const parsed = executeResponseParser(accountSchema, raw);

        expect({
            id: parsed.id,
            isDate: parsed.openedAt instanceof Date,
            iso: parsed.openedAt.toISOString(),
        }).toEqual({
            id: 'acc-42',
            isDate: true,
            iso: '2026-01-15T10:00:00.000Z',
        });
    });

    it('prioritizes ~standard.validate over direct function call for callable schemas (ArkType style)', () => {
        const arkSchema = createArkTypeMockSchema<{ id: string }, { id: string }>((value) => {
            if (typeof (value as { id?: unknown })?.id === 'string') {
                return { value: value as { id: string } };
            }
            return { issues: [{ message: 'id must be a string', path: ['id'] }] };
        });

        let caught: unknown;
        try {
            executeResponseParser(arkSchema, { id: 123 });
        } catch (error) {
            caught = error;
        }

        expect({
            isValidationError: caught instanceof StandardSchemaValidationError,
            issueCount: caught instanceof StandardSchemaValidationError ? caught.issues.length : 0,
        }).toEqual({
            isValidationError: true,
            issueCount: 1,
        });
    });

    it('continues executing plain synchronous mapper functions without ~standard', () => {
        const parsed = executeResponseParser(uppercaseMapper, 'bcp');

        expect(parsed).toEqual({ normalized: 'BCP' });
    });

    it('rejects async Standard Schema promises synchronously and suppresses unhandled rejections', async () => {
        const unhandled: unknown[] = [];
        const onUnhandled = (reason: unknown) => {
            unhandled.push(reason);
        };
        process.on('unhandledRejection', onUnhandled);
        const rejectingAsyncSchema = createAsyncSchema<string>(() => Promise.reject(new Error('async boom')));

        let caught: unknown;
        try {
            executeResponseParser(rejectingAsyncSchema, 'raw');
        } catch (error) {
            caught = error;
        }
        await new Promise((resolve) => setTimeout(resolve, 10));
        process.off('unhandledRejection', onUnhandled);

        expect({
            threwTypeError: caught instanceof TypeError,
            message: caught instanceof Error ? caught.message : undefined,
            unhandledCount: unhandled.length,
        }).toEqual({
            threwTypeError: true,
            message: 'Async response parsing is not supported; `parse` must be synchronous.',
            unhandledCount: 0,
        });
    });

    it('rejects async plain parser functions synchronously and suppresses unhandled rejections', async () => {
        const unhandled: unknown[] = [];
        const onUnhandled = (reason: unknown) => {
            unhandled.push(reason);
        };
        process.on('unhandledRejection', onUnhandled);
        const api = createApiClient({
            baseUrl: 'http://bank.local/api',
            transport: okTransport({ id: 'acc-1' }, 201),
        });

        const caught = await api
            .post('/transfers', { amount: 50 }, { parse: rejectingAsyncFnParser })
            .catch((error: unknown) => error);
        await new Promise((resolve) => setTimeout(resolve, 10));
        process.off('unhandledRejection', onUnhandled);

        expect({
            code: isHttpError(caught) ? caught.code : undefined,
            outcome: isHttpError(caught) ? caught.outcome : undefined,
            status: isHttpError(caught) ? caught.status : undefined,
            unhandledCount: unhandled.length,
        }).toEqual({
            code: 'PARSE_ERROR',
            outcome: 'succeeded',
            status: 201,
            unhandledCount: 0,
        });
    });

    it('defines StandardSchemaValidationError.issues as non-enumerable so cause serialization never leaks PII', () => {
        const validationError = new StandardSchemaValidationError([
            { message: "Invalid enum value, received 'SECRET_ACCOUNT_123'", path: ['secretField'] },
        ]);
        const serializedCause = JSON.stringify(validationError);

        expect({
            includesIssuesKey: Object.keys(validationError).includes('issues'),
            leaksMessageInJson: serializedCause.includes('SECRET_ACCOUNT_123'),
            leaksPathInJson: serializedCause.includes('secretField'),
            readableDirectly: validationError.issues.length,
        }).toEqual({
            includesIssuesKey: false,
            leaksMessageInJson: false,
            leaksPathInJson: false,
            readableDirectly: 1,
        });
    });

    it('transforms response data in ApiClient.get using a Standard Schema', async () => {
        const dateSchema = createObjectSchema<{ createdAt: string }, { createdAt: Date }>('valibot', (value) => {
            const raw = value as { createdAt?: unknown };
            if (typeof raw?.createdAt !== 'string') {
                return { issues: [{ message: 'Expected ISO string', path: ['createdAt'] }] };
            }
            return { value: { createdAt: new Date(raw.createdAt) } };
        });
        const api = createApiClient({
            baseUrl: 'http://bank.local/api',
            transport: okTransport({ createdAt: '2026-06-01T00:00:00.000Z' }),
        });

        const response = await api.get('/timestamp', { parse: dateSchema });

        expect({
            isDate: response.data.createdAt instanceof Date,
            iso: response.data.createdAt.toISOString(),
        }).toEqual({
            isDate: true,
            iso: '2026-06-01T00:00:00.000Z',
        });
    });

    it('normalizes failing Standard Schema issues in ApiClient.post without leaking sensitive issue data', async () => {
        const sensitiveSchema = createObjectSchema<unknown, { iban: string }>('zod', () => ({
            issues: [
                {
                    message: "Invalid enum value. Expected 'PEN' | 'USD', received 'SECRET_IBAN_PE99'",
                    path: ['secretAccount', { key: 'iban' }],
                },
            ],
        }));
        const api = createApiClient({
            baseUrl: 'http://bank.local/api',
            transport: okTransport({ secret: 'raw' }, 201),
        });

        const caught = await api
            .post('/transfers', { amount: 100 }, { parse: sensitiveSchema })
            .catch((error: unknown) => error);
        const serialized = isHttpError(caught) ? JSON.stringify(caught) : '';

        expect({
            isHttpError: isHttpError(caught),
            code: isHttpError(caught) ? caught.code : undefined,
            status: isHttpError(caught) ? caught.status : undefined,
            outcome: isHttpError(caught) ? caught.outcome : undefined,
            message: isHttpError(caught) ? caught.message : undefined,
            reason: isHttpError(caught) ? caught.reason : undefined,
            serverRequestId: isHttpError(caught) ? caught.serverRequestId : undefined,
            leaksSecretInMessage: isHttpError(caught) ? caught.message.includes('SECRET_IBAN_PE99') : true,
            leaksSecretInJson: serialized.includes('SECRET_IBAN_PE99'),
            leaksPathInJson: serialized.includes('secretAccount'),
            hasCauseIssues:
                isHttpError(caught) &&
                caught.cause instanceof StandardSchemaValidationError &&
                caught.cause.issues.length === 1,
        }).toEqual({
            isHttpError: true,
            code: 'PARSE_ERROR',
            status: 201,
            outcome: 'succeeded',
            message: 'Invalid response format',
            reason: undefined,
            serverRequestId: 'srv-parse-1',
            leaksSecretInMessage: false,
            leaksSecretInJson: false,
            leaksPathInJson: false,
            hasCauseIssues: true,
        });
    });

    it('rejects callable ArkType-style schema failures as PARSE_ERROR in ApiClient.post instead of returning ArkErrors', async () => {
        const arkSchema = createArkTypeMockSchema<{ id: string }, { id: string }>((value) => {
            if (typeof (value as { id?: unknown })?.id === 'string') {
                return { value: value as { id: string } };
            }
            return { issues: [{ message: 'id must be a string', path: ['id'] }] };
        });
        const api = createApiClient({
            baseUrl: 'http://bank.local/api',
            transport: okTransport({ id: 999 }, 201),
        });

        const caught = await api
            .post('/transfers', { amount: 50 }, { parse: arkSchema })
            .catch((error: unknown) => error);

        expect({
            isHttpError: caught instanceof HttpError,
            code: isHttpError(caught) ? caught.code : undefined,
            outcome: isHttpError(caught) ? caught.outcome : undefined,
            status: isHttpError(caught) ? caught.status : undefined,
        }).toEqual({
            isHttpError: true,
            code: 'PARSE_ERROR',
            outcome: 'succeeded',
            status: 201,
        });
    });

    it('rejects async Standard Schema in ApiClient.post as PARSE_ERROR with outcome succeeded', async () => {
        const asyncSchema = createAsyncSchema<{ ok: boolean }>(() => Promise.resolve({ value: { ok: true } }));
        const api = createApiClient({
            baseUrl: 'http://bank.local/api',
            transport: okTransport({ ok: true }, 201),
        });

        const caught = await api
            .post('/transfers', { amount: 50 }, { parse: asyncSchema })
            .catch((error: unknown) => error);

        expect({
            code: isHttpError(caught) ? caught.code : undefined,
            outcome: isHttpError(caught) ? caught.outcome : undefined,
            status: isHttpError(caught) ? caught.status : undefined,
        }).toEqual({
            code: 'PARSE_ERROR',
            outcome: 'succeeded',
            status: 201,
        });
    });

    it('memoizes PlatformClient.resource views by Standard Schema instance and transforms result.value', async () => {
        const transport = okTransport({ id: '  acc-1 ', openedAt: '2026-03-01T00:00:00.000Z' });
        const client = createPlatformClient({ baseUrl: 'http://bank.local/api', transport });
        const schema = createObjectSchema<{ id: string; openedAt: string }, Account>('zod', (value) => {
            const raw = value as { id: string; openedAt: string };
            return { value: { id: raw.id.trim(), openedAt: new Date(raw.openedAt) } };
        });

        const firstView = client.resource('/accounts/1', { parse: schema });
        const secondView = client.resource('/accounts/1', { parse: schema });
        await firstView.fetch();
        const snap = firstView.getSnapshot();

        expect({
            sameMemoizedView: firstView === secondView,
            id: snap.data?.id,
            isDate: snap.data?.openedAt instanceof Date,
        }).toEqual({
            sameMemoizedView: true,
            id: 'acc-1',
            isDate: true,
        });
    });

    it('normalizes async Standard Schema in PlatformClient.resource to PARSE_ERROR with outcome succeeded', async () => {
        const unhandled: unknown[] = [];
        const onUnhandled = (reason: unknown) => {
            unhandled.push(reason);
        };
        process.on('unhandledRejection', onUnhandled);
        const asyncSchema = createAsyncSchema<{ id: string }>(() => Promise.reject(new Error('async reject')));
        const client = createPlatformClient({
            baseUrl: 'http://bank.local/api',
            transport: okTransport({ id: 'acc-1' }),
        });

        const resource = client.resource('/accounts/1', { parse: asyncSchema });
        await resource.fetch();
        const snap = resource.getSnapshot();
        await new Promise((resolve) => setTimeout(resolve, 10));
        process.off('unhandledRejection', onUnhandled);

        expect({
            status: snap.status,
            code: snap.error?.code,
            outcome: snap.error?.outcome,
            unhandledCount: unhandled.length,
        }).toEqual({
            status: 'error',
            code: 'PARSE_ERROR',
            outcome: 'succeeded',
            unhandledCount: 0,
        });
    });

    it('validates and transforms PlatformClient.mutation responses using a Standard Schema', async () => {
        const schema = createObjectSchema<{ id: string; openedAt: string }, Account>('valibot', (value) => {
            const raw = value as { id?: unknown; openedAt?: unknown };
            if (typeof raw?.id !== 'string' || typeof raw?.openedAt !== 'string') {
                return { issues: [{ message: 'Invalid response' }] };
            }
            return { value: { id: raw.id.trim(), openedAt: new Date(raw.openedAt) } };
        });
        const client = createPlatformClient({
            baseUrl: 'http://bank.local/api',
            transport: okTransport({ id: ' acc-9 ', openedAt: '2026-04-01T00:00:00.000Z' }, 201),
        });
        const mutation = client.mutation({
            request: (alias: string) => ({ url: '/accounts', method: 'POST', body: { alias } }),
            parse: schema,
        });

        const created = await mutation.mutateAsync('Cuenta Sueldo');

        expect({
            id: created.id,
            isDate: created.openedAt instanceof Date,
        }).toEqual({
            id: 'acc-9',
            isDate: true,
        });
    });

    it('infers Standard Schema output types ahead of callable ArkType return types across core APIs', () => {
        const api = createApiClient({ baseUrl: 'http://bank.local/api', transport: okTransport({}) });
        const client = createPlatformClient(api);
        const arkSchema = createArkTypeMockSchema<{ id: string; openedAt: string }, Account>((value) => ({
            value: value as Account,
        }));
        const transformingSchema = createObjectSchema<string, Date>('zod', (value) => ({
            value: new Date(String(value)),
        }));
        const v11OptionsSchema: StandardSchemaV1<string, number> = {
            '~standard': {
                version: 1,
                vendor: 'valibot',
                validate: (value, _options?: StandardSchemaV1.Options) => ({ value: Number(value) }),
            },
        };
        const plainMapper = (raw: unknown): Account => raw as Account;

        const checkTypes = () => ({
            arkGet: api.get('/accounts/1', { parse: arkSchema }),
            arkPost: api.post('/accounts', { alias: 'A' }, { parse: arkSchema }),
            arkResource: client.resource('/accounts/1', { parse: arkSchema }),
            arkMutation: client.mutation({
                request: () => ({ url: '/accounts', method: 'POST' }),
                parse: arkSchema,
            }),
            transformingGet: api.get('/server-time', { parse: transformingSchema }),
            v11OptionsGet: api.get('/count', { parse: v11OptionsSchema }),
            plainFnGet: api.get('/accounts/2', { parse: plainMapper }),
        });

        expectTypeOf<ReturnType<typeof checkTypes>>().toEqualTypeOf<{
            arkGet: Promise<HttpResponse<Account>>;
            arkPost: Promise<HttpResponse<Account>>;
            arkResource: Resource<Account>;
            arkMutation: Mutation<void, Account>;
            transformingGet: Promise<HttpResponse<Date>>;
            v11OptionsGet: Promise<HttpResponse<number>>;
            plainFnGet: Promise<HttpResponse<Account>>;
        }>();
    });
});
