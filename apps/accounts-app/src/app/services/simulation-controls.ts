import { Injectable, signal } from '@angular/core';

export type SimulationMode = 'normal' | 'slow' | 'fail-503' | 'fail-401';

/**
 * Shared reactive controls read by the `@bank/http-angular` DI interceptor to
 * append `?delay=` / `?fail=` query parameters against `@bank/mock-api`.
 */
@Injectable({ providedIn: 'root' })
export class SimulationControls {
    readonly mode = signal<SimulationMode>('normal');
    readonly lastObservedError = signal<{
        code: string;
        status?: number;
        message: string;
        correlationId?: string;
    } | null>(null);

    setMode(next: SimulationMode): void {
        this.mode.set(next);
        this.lastObservedError.set(null);
    }

    clearError(): void {
        this.lastObservedError.set(null);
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
