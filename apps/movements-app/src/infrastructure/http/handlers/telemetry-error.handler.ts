import type { HttpError, HttpErrorHandler } from '@bank-http/react';

import type { SimulationStore } from '../../../presentation/state/simulation.store';

/**
 * Global side-effect error observer recording non-validation HTTP errors for
 * the top telemetry banner without altering the thrown `HttpError`.
 */
export function createTelemetryErrorHandler(simulation: SimulationStore): HttpErrorHandler {
    return (error: HttpError) => {
        if (error.status === 400) {
            return;
        }
        simulation.recordError({
            code: error.code,
            status: error.status,
            message: error.message,
            correlationId: error.correlationId,
        });
    };
}
