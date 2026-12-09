import { type ApplicationConfig, inject, provideBrowserGlobalErrorListeners } from '@angular/core';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import {
    provideHttpPlatform,
    withHttpErrorHandler,
    withHttpErrorMapper,
    withHttpInterceptors,
    withHttpRetry,
    type HttpPlatformInterceptor,
} from '@bank/http-angular';

import { routes } from './app.routes';
import { SimulationControls } from './services/simulation-controls';

const simulationInterceptor: HttpPlatformInterceptor = (req, next) => {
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

export const appConfig: ApplicationConfig = {
    providers: [
        provideBrowserGlobalErrorListeners(),
        provideRouter(routes, withComponentInputBinding()),
        provideHttpPlatform(
            {
                baseUrl: 'http://localhost:3001/api',
                timeoutMs: 8_000,
                headers: { 'X-Channel': 'accounts-angular' },
                credentials: 'include',
            },
            withHttpRetry({ maxAttempts: 2, baseDelayMs: 300 }),
            withHttpInterceptors([simulationInterceptor]),
            withHttpErrorMapper((error) => {
                if (error.status === 503) {
                    return error.with({
                        message: 'El servicio de cuentas no está disponible temporalmente. Intenta nuevamente.',
                    });
                }
                if (error.status === 401) {
                    return error.with({
                        message: 'Tu sesión bancaria expiró. Vuelve a iniciar sesión para continuar.',
                    });
                }
                return error;
            }),
            withHttpErrorHandler((error) => {
                const controls = inject(SimulationControls);
                controls.lastObservedError.set({
                    code: error.code,
                    status: error.status,
                    message: error.message,
                    correlationId: error.correlationId,
                });
            }),
        ),
    ],
};
