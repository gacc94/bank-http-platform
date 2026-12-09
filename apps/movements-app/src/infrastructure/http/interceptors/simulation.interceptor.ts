import type { HttpPlatformInterceptor } from '@bank/http-react';

import type { SimulationStore } from '../../../presentation/state/simulation.store';

/**
 * HTTP interceptor appending `?delay=` and `?fail=` simulation query parameters
 * configured in the top toolbar to outgoing requests.
 */
export function createSimulationInterceptor(simulation: SimulationStore): HttpPlatformInterceptor {
    return (req, next) => {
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
}
