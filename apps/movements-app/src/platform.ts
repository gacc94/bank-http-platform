import {
    createPlatformClient,
    type HttpPlatformInterceptor,
    type HttpTransport,
    type PlatformClient,
} from '@bank/http-react';
import { useSyncExternalStore } from 'react';

export type SimulationMode = 'normal' | 'slow' | 'fail-503' | 'fail-401';

export interface ObservedError {
    readonly code: string;
    readonly status?: number;
    readonly message: string;
    readonly correlationId?: string;
}

interface SimulationState {
    readonly mode: SimulationMode;
    readonly lastObservedError: ObservedError | null;
}

export class SimulationStore {
    private state: SimulationState = Object.freeze({ mode: 'normal', lastObservedError: null });
    private readonly listeners = new Set<() => void>();

    readonly getSnapshot = (): SimulationState => this.state;

    readonly subscribe = (listener: () => void): (() => void) => {
        this.listeners.add(listener);
        return () => {
            this.listeners.delete(listener);
        };
    };

    setMode(mode: SimulationMode): void {
        this.state = Object.freeze({ mode, lastObservedError: null });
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

export function createMovementsPlatformClient(
    simulation: SimulationStore,
    overrides?: { baseUrl?: string; transport?: HttpTransport; correlationIdFactory?: () => string },
): PlatformClient {
    const simulationInterceptor: HttpPlatformInterceptor = (req, next) => {
        const params = simulation.buildQueryParams();
        if (!params.delay && !params.fail) {
            return next(req);
        }

        const parsed = new URL(req.url);
        if (params.delay) {
            parsed.searchParams.set('delay', String(params.delay));
        }
        if (params.fail) {
            parsed.searchParams.set('fail', String(params.fail));
        }
        return next({ ...req, url: parsed.toString() });
    };

    return createPlatformClient({
        baseUrl: overrides?.baseUrl ?? 'http://localhost:3001/api',
        timeoutMs: 8_000,
        headers: { 'X-Channel': 'movements-react' },
        credentials: 'include',
        retry: { maxAttempts: 2, baseDelayMs: 300 },
        transport: overrides?.transport,
        correlationIdFactory: overrides?.correlationIdFactory,
        interceptors: [simulationInterceptor],
        errorMapper: (error) => {
            if (error.status === 503) {
                return error.with({
                    message: 'El servicio de movimientos no está disponible temporalmente. Intenta nuevamente.',
                });
            }
            if (error.status === 401) {
                return error.with({
                    message: 'Tu sesión bancaria expiró. Vuelve a iniciar sesión para continuar.',
                });
            }
            return error;
        },
        onError: (error) => {
            // Keep 400 form validation errors scoped to the form rather than
            // duplicating them in the global top telemetry banner.
            if (error.status === 400) {
                return;
            }
            simulation.recordError({
                code: error.code,
                status: error.status,
                message: error.message,
                correlationId: error.correlationId,
            });
        },
    });
}
