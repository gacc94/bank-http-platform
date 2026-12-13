import { useCallback, useEffect, useState } from 'react';

import { runViewTransition } from '../utils/view-transition';

const MOVEMENT_DETAIL_RE = /^\/movements\/([^/]+)\/?$/;

function readMovementIdFromLocation(): string | null {
    if (typeof window === 'undefined') {
        return null;
    }
    const match = MOVEMENT_DETAIL_RE.exec(window.location.pathname);
    if (!match?.[1]) {
        return null;
    }
    try {
        return decodeURIComponent(match[1]);
    } catch {
        return match[1];
    }
}

export interface MovementRoute {
    readonly movementId: string | null;
    readonly openMovement: (id: string) => void;
    readonly backToList: () => void;
}

/**
 * Lightweight History API router switching between the `/movements` list screen
 * and the `/movements/:id` full-screen detail view using the browser View
 * Transitions API (`document.startViewTransition`) — mirroring Angular's
 * `withViewTransitions()` in `@bank/accounts-app`.
 */
export function useMovementRoute(): MovementRoute {
    const [movementId, setMovementId] = useState<string | null>(readMovementIdFromLocation);

    useEffect(() => {
        if (typeof window === 'undefined') {
            return undefined;
        }
        const handlePopState = () => {
            const nextId = readMovementIdFromLocation();
            runViewTransition(() => {
                setMovementId(nextId);
            });
        };
        window.addEventListener('popstate', handlePopState);
        return () => {
            window.removeEventListener('popstate', handlePopState);
        };
    }, []);

    const openMovement = useCallback((id: string) => {
        if (typeof window !== 'undefined') {
            const nextPath = `/movements/${encodeURIComponent(id)}`;
            if (window.location.pathname !== nextPath) {
                window.history.pushState(null, '', nextPath);
            }
        }
        runViewTransition(() => {
            setMovementId(id);
        });
    }, []);

    const backToList = useCallback(() => {
        if (typeof window !== 'undefined' && window.location.pathname !== '/movements') {
            window.history.pushState(null, '', '/movements');
        }
        runViewTransition(() => {
            setMovementId(null);
        });
    }, []);

    return { movementId, openMovement, backToList };
}
