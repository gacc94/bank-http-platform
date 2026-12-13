import { flushSync } from 'react-dom';

interface ViewTransitionLike {
    readonly finished?: Promise<void>;
}

type DocumentWithViewTransition = Document & {
    startViewTransition?: (updateCallback: () => void) => ViewTransitionLike | undefined;
};

/**
 * Wraps a user-triggered React state update with the browser View Transitions
 * API (`document.startViewTransition` + `flushSync`) for smooth visual
 * transitions between list selections, filters, and detail panels.
 *
 * Falls back transparently to a regular state update in browsers/environments
 * without View Transitions support (SSR, jsdom, older browsers) or when the
 * user has enabled `prefers-reduced-motion: reduce`.
 */
export function runViewTransition(update: () => void): void {
    if (typeof document === 'undefined') {
        update();
        return;
    }

    const prefersReducedMotion =
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const doc = document as DocumentWithViewTransition;
    if (prefersReducedMotion || typeof doc.startViewTransition !== 'function') {
        update();
        return;
    }

    const transition = doc.startViewTransition(() => {
        flushSync(update);
    });
    // Suppress AbortError/InvalidStateError rejections when rapid clicks skip an active transition.
    void transition?.finished?.catch(() => {});
}
