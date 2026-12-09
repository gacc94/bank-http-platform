import { Injectable, signal } from '@angular/core';

export type SimulationMode = 'normal' | 'slow' | 'fail-503' | 'fail-401';

export interface ObservedHttpError {
    readonly code: string;
    readonly status?: number;
    readonly message: string;
    readonly correlationId?: string;
}

/**
 * Shared reactive UI controls read by the HTTP infrastructure interceptor and
 * global error handler to demonstrate live latency, retries, and error telemetry.
 */
@Injectable({ providedIn: 'root' })
export class SimulationControls {
    readonly mode = signal<SimulationMode>('normal');
    readonly lastObservedError = signal<ObservedHttpError | null>(null);
    readonly refreshTick = signal(0);

    setMode(next: SimulationMode): void {
        this.mode.set(next);
        this.lastObservedError.set(null);
    }

    clearError(): void {
        this.lastObservedError.set(null);
    }

    notifyRefresh(): void {
        this.refreshTick.update((count) => count + 1);
    }

    buildQueryParams(): { delay?: number; fail?: number } {
        switch (this.mode()) {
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
}
