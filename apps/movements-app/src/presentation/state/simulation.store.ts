import { useSyncExternalStore } from 'react';

export type SimulationMode = 'normal' | 'slow' | 'fail-503' | 'fail-401';

export interface ObservedError {
    readonly code: string;
    readonly status?: number;
    readonly message: string;
    readonly correlationId?: string;
}

export interface SimulationState {
    readonly mode: SimulationMode;
    readonly lastObservedError: ObservedError | null;
}

export class SimulationStore {
    private state: SimulationState = Object.freeze({
        mode: 'normal',
        lastObservedError: null,
    });
    private readonly listeners = new Set<() => void>();
    private readonly refreshListeners = new Set<() => void>();

    readonly getSnapshot = (): SimulationState => this.state;

    readonly subscribe = (listener: () => void): (() => void) => {
        this.listeners.add(listener);
        return () => {
            this.listeners.delete(listener);
        };
    };

    readonly subscribeRefresh = (listener: () => void): (() => void) => {
        this.refreshListeners.add(listener);
        return () => {
            this.refreshListeners.delete(listener);
        };
    };

    setMode(mode: SimulationMode): void {
        this.state = Object.freeze({ ...this.state, mode, lastObservedError: null });
        this.notify();
    }

    recordError(error: ObservedError): void {
        this.state = Object.freeze({ ...this.state, lastObservedError: error });
        this.notify();
    }

    clearError(): void {
        this.state = Object.freeze({ ...this.state, lastObservedError: null });
        this.notify();
    }

    notifyRefresh(): void {
        for (const listener of this.refreshListeners) {
            listener();
        }
    }

    buildQueryParams(): { delay?: number; fail?: number } {
        switch (this.state.mode) {
            case 'slow': {
                return { delay: 1200 };
            }
            case 'fail-503': {
                return { delay: 250, fail: 503 };
            }
            case 'fail-401': {
                return { fail: 401 };
            }
            case 'normal': {
                return {};
            }
        }
    }

    private notify(): void {
        for (const listener of this.listeners) {
            listener();
        }
    }
}

export function useSimulationStore(store: SimulationStore): SimulationState {
    return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
}
