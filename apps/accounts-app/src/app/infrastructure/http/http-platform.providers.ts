import { makeEnvironmentProviders, type EnvironmentProviders } from '@angular/core';
import {
    provideHttpPlatform,
    withHttpErrorHandler,
    withHttpErrorMapper,
    withHttpInterceptors,
    withHttpRetry,
    type HttpClientConfig,
} from '@bank-http/angular';

import { AccountsRepository } from '../../domain/ports/accounts.repository';
import { telemetryErrorHandler } from './handlers/telemetry-error.handler';
import { simulationInterceptor } from './interceptors/simulation.interceptor';
import { bankingErrorMapper } from './mappers/banking-error.mapper';
import { HttpAccountsRepository } from './repositories/http-accounts.repository';

const DEFAULT_ACCOUNTS_HTTP_CONFIG: HttpClientConfig = {
    baseUrl: 'http://localhost:3001/api',
    timeoutMs: 8_000,
    headers: { 'X-Channel': 'accounts-angular' },
    credentials: 'include',
};

/**
 * Registers the HTTP platform configuration (interceptors, idempotent retries,
 * domain error mapper, global error observer) and binds the `AccountsRepository`
 * domain port to its `HttpAccountsRepository` adapter.
 */
export function provideAccountsHttp(overrides: Partial<HttpClientConfig> = {}): EnvironmentProviders {
    const { retry, ...configOverrides } = overrides;
    return makeEnvironmentProviders([
        provideHttpPlatform(
            { ...DEFAULT_ACCOUNTS_HTTP_CONFIG, ...configOverrides },
            withHttpRetry(retry ?? { maxAttempts: 2, baseDelayMs: 300 }),
            withHttpInterceptors([simulationInterceptor]),
            withHttpErrorMapper([bankingErrorMapper]),
            withHttpErrorHandler([telemetryErrorHandler]),
        ),
        { provide: AccountsRepository, useClass: HttpAccountsRepository },
    ]);
}
