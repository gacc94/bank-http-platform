import { computed, DestroyRef, signal, type Injector, type Signal } from '@angular/core';
import type { LoadingSnapshot } from '@bank/http-core';

import { injectPlatformClient, resolveFromInjector } from './tokens';

export interface InjectLoadingOptions {
    injector?: Injector;
}

/**
 * Exposes a reactive global `Signal<boolean>` (`true` while at least one tracked
 * HTTP request is in flight), automatically unsubscribing on `DestroyRef`.
 */
export function injectHttpLoading(options?: InjectLoadingOptions): Signal<boolean> {
    const client = injectPlatformClient(options);
    const destroyRef = resolveFromInjector(DestroyRef, injectHttpLoading, options?.injector);
    const loading = client.http.loading;

    const snapshot = signal<LoadingSnapshot>(loading.getSnapshot());
    const unsubscribe = loading.subscribe(() => {
        snapshot.set(loading.getSnapshot());
    });

    destroyRef?.onDestroy(unsubscribe);
    return computed(() => snapshot().isLoading);
}
