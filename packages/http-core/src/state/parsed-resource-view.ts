import { createParseError } from '../http/errors';
import { executeResponseParser, type ResponseParser } from '../http/parser';
import type { ExternalStore, Listener } from '../primitives/subscribable';
import { IDLE_RESOURCE_STATE, type Resource, type ResourceState } from './resource';

export interface RawResponseEnvelope {
    readonly data: unknown;
    readonly status: number;
    readonly correlationId: string;
    readonly serverRequestId?: string;
}

/**
 * Lightweight observer-side view over a shared raw `Resource<RawResponseEnvelope>`.
 *
 * Allows multiple consumers requesting the same URL with different `parse`
 * mappers or Standard Schemas (e.g. `toAccountCard` vs `AccountDetailSchema`)
 * to share a single cached raw network request without overwriting each other's
 * transformed data.
 */
export class ParsedResourceView<TData> implements ExternalStore<ResourceState<TData>> {
    private readonly source: Resource<RawResponseEnvelope>;
    private readonly parse?: ResponseParser<TData>;
    private lastSourceSnapshot: ResourceState<RawResponseEnvelope> | undefined;
    private cachedSnapshot: ResourceState<TData> = IDLE_RESOURCE_STATE;

    constructor(source: Resource<RawResponseEnvelope>, parse?: ResponseParser<TData>) {
        this.source = source;
        this.parse = parse;
    }

    readonly subscribe = (listener: Listener): (() => void) => this.source.subscribe(listener);

    get hasObservers(): boolean {
        return this.source.hasObservers;
    }

    readonly getSnapshot = (): ResourceState<TData> => {
        const sourceSnap = this.source.getSnapshot();
        if (sourceSnap === this.lastSourceSnapshot) {
            return this.cachedSnapshot;
        }
        this.lastSourceSnapshot = sourceSnap;

        if (sourceSnap.data === undefined) {
            this.cachedSnapshot = Object.freeze({
                status: sourceSnap.status,
                data: undefined,
                error: sourceSnap.error,
                isFetching: sourceSnap.isFetching,
            });
            return this.cachedSnapshot;
        }

        if (!this.parse) {
            this.cachedSnapshot = Object.freeze({
                status: sourceSnap.status,
                data: sourceSnap.data.data as TData,
                error: sourceSnap.error,
                isFetching: sourceSnap.isFetching,
            });
            return this.cachedSnapshot;
        }

        try {
            const parsed = executeResponseParser(this.parse, sourceSnap.data.data);
            this.cachedSnapshot = Object.freeze({
                status: sourceSnap.status,
                data: parsed,
                error: sourceSnap.error,
                isFetching: sourceSnap.isFetching,
            });
            return this.cachedSnapshot;
        } catch (error) {
            const parseError = createParseError(error, {
                status: sourceSnap.data.status,
                outcome: 'succeeded',
                correlationId: sourceSnap.data.correlationId,
                serverRequestId: sourceSnap.data.serverRequestId,
            });
            this.cachedSnapshot = Object.freeze({
                status: 'error',
                data: undefined,
                error: parseError,
                isFetching: sourceSnap.isFetching,
            });
            return this.cachedSnapshot;
        }
    };

    setFetcher(): void {
        // Shared declarative views delegate fetching to the underlying raw resource.
    }

    async fetch(options?: { force?: boolean }): Promise<TData | undefined> {
        const envelope = await this.source.fetch(options);
        if (envelope === undefined) {
            return undefined;
        }
        const snap = this.getSnapshot();
        return snap.status === 'error' ? undefined : snap.data;
    }

    refetch(): Promise<TData | undefined> {
        return this.fetch({ force: true });
    }

    fetchIfIdle(): Promise<TData | undefined> | undefined {
        if (this.source.getSnapshot().status === 'idle') {
            return this.fetch();
        }
        return undefined;
    }

    cancel(): void {
        this.source.cancel();
    }

    reset(): void {
        this.source.reset();
    }
}
