import { Service } from '@angular/core';
import { encodePath, injectApiClient } from '@bank-http/angular';

import type { Account, AccountFilter } from '../../../domain/models/account.model';
import { AccountsRepository } from '../../../domain/ports/accounts.repository';
import { parseAccount, parseAccounts } from '../mappers/account.mapper';

/**
 * Driven HTTP adapter implementing the `AccountsRepository` domain port using
 * `@bank-http/angular`'s base `injectApiClient()` with in-pipeline `parse`
 * validation and `encodePath` segment encoding.
 */
@Service({ autoProvided: false })
export class HttpAccountsRepository extends AccountsRepository {
    private readonly http = injectApiClient();

    override async findAll(filter?: AccountFilter, signal?: AbortSignal): Promise<Account[]> {
        const { data } = await this.http.get('/accounts', {
            params: {
                status: filter?.status,
                currency: filter?.currency,
            },
            signal,
            parse: parseAccounts,
        });
        return data;
    }

    override async findById(id: string, signal?: AbortSignal): Promise<Account> {
        const { data } = await this.http.get(encodePath`/accounts/${id}`, {
            signal,
            parse: parseAccount,
        });
        return data;
    }

    override async updateAlias(id: string, alias: string): Promise<Account> {
        const { data } = await this.http.put<Account, { alias: string }>(
            encodePath`/accounts/${id}`,
            { alias },
            { parse: parseAccount },
        );
        return data;
    }

    override async resetDemoData(): Promise<void> {
        await this.http.post<void>('/reset');
    }
}
