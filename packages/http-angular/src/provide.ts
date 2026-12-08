import {
    DestroyRef,
    EnvironmentInjector,
    inject,
    makeEnvironmentProviders,
    type EnvironmentProviders,
} from '@angular/core';
import { createPlatformClient, isPlatformClient, type HttpClientConfig, type PlatformClient } from '@bank/http-core';

import { applyFeaturesToConfig, bindInterceptorToInjector, type HttpPlatformFeature } from './features';
import { HTTP_PLATFORM_CLIENT } from './tokens';

export type HttpPlatformInput = HttpClientConfig | PlatformClient | (() => HttpClientConfig | PlatformClient);

/**
 * Registers `@bank/http-angular` in an Angular application's environment providers
 * (`app.config.ts`), supporting declarative configuration, an existing `PlatformClient`,
 * or a DI-aware factory function.
 *
 * When `provideHttpPlatform` creates the `PlatformClient` instance, it automatically
 * aborts in-flight requests and purges cached resources on `EnvironmentInjector`
 * destruction (essential for SSR and clean session teardown).
 */
export function provideHttpPlatform(
    input?: HttpPlatformInput,
    ...features: readonly HttpPlatformFeature[]
): EnvironmentProviders {
    return makeEnvironmentProviders([
        {
            provide: HTTP_PLATFORM_CLIENT,
            useFactory: (): PlatformClient => {
                const envInjector = inject(EnvironmentInjector);
                const destroyRef = inject(DestroyRef);
                const resolved = typeof input === 'function' ? input() : (input ?? {});

                if (isPlatformClient(resolved)) {
                    const ejectors: Array<() => void> = [];
                    for (const feature of features) {
                        if (feature.kind !== 'interceptors') {
                            throw new Error(
                                `Feature "${feature.kind}" cannot be applied to a pre-constructed PlatformClient instance. Pass HttpClientConfig (or a factory returning config) instead.`,
                            );
                        }
                        for (const interceptor of feature.interceptors) {
                            ejectors.push(
                                resolved.http.interceptors.use(bindInterceptorToInjector(interceptor, envInjector)),
                            );
                        }
                    }

                    if (ejectors.length > 0) {
                        destroyRef.onDestroy(() => {
                            for (const eject of ejectors) {
                                eject();
                            }
                        });
                    }

                    return resolved;
                }

                const mergedConfig = applyFeaturesToConfig(resolved, features, envInjector);
                const client = createPlatformClient(mergedConfig);
                destroyRef.onDestroy(() => client.clear());
                return client;
            },
        },
    ]);
}
