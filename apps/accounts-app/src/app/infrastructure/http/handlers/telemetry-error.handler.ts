import { inject } from '@angular/core';
import type { HttpError, HttpErrorHandler } from '@bank-http/angular';

import { SimulationControls } from '../../../presentation/state/simulation-controls';

/**
 * Global side-effect error observer recording non-validation HTTP errors for
 * the top telemetry banner without altering the thrown `HttpError`.
 */
export const telemetryErrorHandler: HttpErrorHandler = (error: HttpError): void => {
    if (error.status === 400) {
        return;
    }
    const controls = inject(SimulationControls);
    controls.lastObservedError.set({
        code: error.code,
        status: error.status,
        message: error.message,
        correlationId: error.correlationId,
    });
};
