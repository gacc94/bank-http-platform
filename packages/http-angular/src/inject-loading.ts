import { DestroyRef, signal, type Injector, type Signal } from '@angular/core';

import { injectPlatformClient, resolveFromInjector } from './tokens';

export interface InjectLoadingOptions {
    injector?: Injector;
    /** Explicit `DestroyRef` when supplying a custom `Injector` that does not provide one. */
    destroyRef?: DestroyRef;
    /**
     * Optional delay in milliseconds before flipping the signal to `true`,
     * preventing spinner flicker on fast responses (e.g. `150`). Defaults to `0` (immediate).
     */
    delayMs?: number;
}

/**
 * Exposes a reactive global `Signal<boolean>` (`true` while at least one tracked
 * HTTP request is in flight), automatically unsubscribing on `DestroyRef`.
 */
export function injectHttpLoading(options?: InjectLoadingOptions): Signal<boolean> {
    const client = injectPlatformClient(options);
    const destroyRef = options?.destroyRef ?? resolveFromInjector(DestroyRef, injectHttpLoading, options?.injector);
    if (!destroyRef) {
        throw new Error(
            'No DestroyRef found for injectHttpLoading(). Pass options.destroyRef or use an Injector providing DestroyRef to prevent subscription leaks.',
        );
    }

    const loading = client.http.loading;
    const delayMs =
        typeof options?.delayMs === 'number' && Number.isFinite(options.delayMs) && options.delayMs > 0
            ? options.delayMs
            : 0;

    if (delayMs === 0) {
        const isLoading = signal<boolean>(loading.getSnapshot().isLoading);
        const unsubscribe = loading.subscribe(() => {
            isLoading.set(loading.getSnapshot().isLoading);
        });
        destroyRef.onDestroy(unsubscribe);
        return isLoading.asReadonly();
    }

    const isLoading = signal<boolean>(false);
    let showTimer: ReturnType<typeof setTimeout> | undefined;

    const clearShowTimer = (): void => {
        if (showTimer !== undefined) {
            clearTimeout(showTimer);
            showTimer = undefined;
        }
    };

    const syncLoading = (): void => {
        if (loading.getSnapshot().isLoading) {
            if (!isLoading() && showTimer === undefined) {
                showTimer = setTimeout(() => {
                    showTimer = undefined;
                    if (loading.getSnapshot().isLoading) {
                        isLoading.set(true);
                    }
                }, delayMs);
            }
        } else {
            clearShowTimer();
            isLoading.set(false);
        }
    };

    syncLoading();
    const unsubscribe = loading.subscribe(syncLoading);
    destroyRef.onDestroy(() => {
        clearShowTimer();
        unsubscribe();
    });

    return isLoading.asReadonly();
}
