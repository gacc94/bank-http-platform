export interface CombinedAbortSignal {
    readonly signal: AbortSignal;
    readonly cleanup: () => void;
}

const NOOP_CLEANUP = (): void => {};

/**
 * Combines two `AbortSignal`s into a single signal that aborts as soon as
 * either source aborts. Uses native `AbortSignal.any()` when available, or a
 * leak-free listener fallback with an explicit `cleanup()` handle for older
 * runtimes (e.g. Node 20.0–20.2).
 */
export function combineAbortSignals(primary: AbortSignal, secondary: AbortSignal): CombinedAbortSignal {
    if (primary === secondary) {
        return { signal: primary, cleanup: NOOP_CLEANUP };
    }
    if (typeof AbortSignal.any === 'function') {
        return { signal: AbortSignal.any([primary, secondary]), cleanup: NOOP_CLEANUP };
    }

    const controller = new AbortController();
    if (primary.aborted) {
        controller.abort(primary.reason);
        return { signal: controller.signal, cleanup: NOOP_CLEANUP };
    }
    if (secondary.aborted) {
        controller.abort(secondary.reason);
        return { signal: controller.signal, cleanup: NOOP_CLEANUP };
    }

    const cleanup = () => {
        primary.removeEventListener('abort', onPrimaryAbort);
        secondary.removeEventListener('abort', onSecondaryAbort);
    };
    const onPrimaryAbort = () => {
        cleanup();
        controller.abort(primary.reason);
    };
    const onSecondaryAbort = () => {
        cleanup();
        controller.abort(secondary.reason);
    };

    primary.addEventListener('abort', onPrimaryAbort, { once: true });
    secondary.addEventListener('abort', onSecondaryAbort, { once: true });
    return { signal: controller.signal, cleanup };
}
