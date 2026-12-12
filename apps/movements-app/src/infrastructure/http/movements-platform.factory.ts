import { createPlatformClient, type HttpClientConfig, type PlatformClient } from '@bank-http/react';

import type { SimulationStore } from '../../presentation/state/simulation.store';
import { createTelemetryErrorHandler } from './handlers/telemetry-error.handler';
import { createSimulationInterceptor } from './interceptors/simulation.interceptor';
import { bankingErrorMapper } from './mappers/banking-error.mapper';

const DEFAULT_MOVEMENTS_HTTP_CONFIG: HttpClientConfig = {
    baseUrl: 'http://localhost:3001/api',
    timeoutMs: 8_000,
    headers: { 'X-Channel': 'movements-react' },
    credentials: 'include',
    retry: { maxAttempts: 2, baseDelayMs: 300 },
};

/**
 * Builds the configured `PlatformClient` wiring modular HTTP interceptors,
 * idempotent retries, domain error mapper, and global error observer.
 */
export function createMovementsPlatformClient(
    simulation: SimulationStore,
    overrides: Partial<HttpClientConfig> = {},
): PlatformClient {
    return createPlatformClient({
        ...DEFAULT_MOVEMENTS_HTTP_CONFIG,
        ...overrides,
        interceptors: [createSimulationInterceptor(simulation), ...(overrides.interceptors ?? [])],
        errorMapper: overrides.errorMapper ?? [bankingErrorMapper],
        onError: overrides.onError ?? [createTelemetryErrorHandler(simulation)],
    });
}
