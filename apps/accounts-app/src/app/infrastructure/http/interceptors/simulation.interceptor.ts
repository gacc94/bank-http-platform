import { inject } from '@angular/core';
import type { HttpPlatformInterceptor } from '@bank-http/angular';

import { SimulationControls } from '../../../presentation/state/simulation-controls';

/**
 * DI-aware HTTP interceptor appending `?delay=` and `?fail=` simulation query
 * parameters configured in the top toolbar to outgoing requests.
 */
export const simulationInterceptor: HttpPlatformInterceptor = (req, next) => {
    // Call `inject(...)` synchronously before invoking `next(req)`
    const controls = inject(SimulationControls);
    const params = controls.buildQueryParams();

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
