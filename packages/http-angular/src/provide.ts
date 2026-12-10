import {
    DestroyRef,
    EnvironmentInjector,
    inject,
    makeEnvironmentProviders,
    type EnvironmentProviders,
} from '@angular/core';
import { createPlatformClient, isPlatformClient, type HttpClientConfig, type PlatformClient } from '@bank-http/core';

import { applyFeaturesToConfig, type HttpPlatformFeature } from './features';
import { HTTP_PLATFORM_CLIENT } from './tokens';

export type HttpPlatformInput = HttpClientConfig | PlatformClient | (() => HttpClientConfig | PlatformClient);

/**
 * Registers `@bank-http/angular` in an Angular application's environment providers
 * (`app.config.ts`), supporting declarative configuration, an existing `PlatformClient`,
 * or a DI-aware factory function.
 *
 * When `provideHttpPlatform` creates the `PlatformClient` instance, it automatically
 * aborts in-flight requests and purges cached resources on `EnvironmentInjector`
 * destruction (essential for SSR and clean session teardown).
 *
 * Pre-constructed `PlatformClient` instances cannot be combined with `withHttp*`
 * features so lazy routes never mutate shared client interceptors or policies.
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
                    if (features.length > 0) {
                        const featureNames = features.map((feature) => `"${feature.kind}"`).join(', ');
                        throw new Error(
                            `Feature(s) ${featureNames} cannot be applied to a pre-constructed PlatformClient instance because mutating a shared client would leak interceptors or policies across routes. Pass HttpClientConfig (or a factory returning config) instead.`,
                        );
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
