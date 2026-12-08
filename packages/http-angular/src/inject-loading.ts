import { computed, DestroyRef, signal, type Injector, type Signal } from '@angular/core';
import { normalizeRoutePath, type LoadingSnapshot } from '@bank/http-core';

import { injectPlatformClient, resolveFromInjector } from './tokens';

export interface InjectLoadingOptions {
    injector?: Injector;
}

/**
 * Exposes the full reactive `LoadingSnapshot` (`isLoading`, `pendingCount`, `byKey`)
 * as a read-only Angular Signal, automatically unsubscribing on `DestroyRef`.
 */
export function injectHttpLoadingState(options?: InjectLoadingOptions): Signal<LoadingSnapshot> {
    const client = injectPlatformClient(options);
    const destroyRef = resolveFromInjector(DestroyRef, injectHttpLoadingState, options?.injector);
    const loading = client.http.loading;

    const snapshot = signal<LoadingSnapshot>(loading.getSnapshot());
    const unsubscribe = loading.subscribe(() => {
        snapshot.set(loading.getSnapshot());
    });

    destroyRef?.onDestroy(unsubscribe);
    return snapshot.asReadonly();
}

/**
 * Exposes a reactive `Signal<boolean>` indicating whether HTTP requests are active.
 * - Without arguments: global loading indicator (`pendingCount > 0`).
 * - With a route/key string or Signal-reading function: granular indicator for that key.
 */
export function injectHttpLoading(
    key?: string | (() => string | undefined),
    options?: InjectLoadingOptions,
): Signal<boolean> {
    const snapshot = injectHttpLoadingState(options);

    if (key === undefined) {
        return computed(() => snapshot().isLoading);
    }

    return computed(() => {
        const resolvedKey = typeof key === 'function' ? key() : key;
        if (resolvedKey === undefined) {
            return false;
        }

        const { byKey } = snapshot();
        if ((byKey[resolvedKey] ?? 0) > 0) {
            return true;
        }
        if (resolvedKey.length > 0) {
            return (byKey[normalizeRoutePath(resolvedKey)] ?? 0) > 0;
        }
        return false;
    });
}
