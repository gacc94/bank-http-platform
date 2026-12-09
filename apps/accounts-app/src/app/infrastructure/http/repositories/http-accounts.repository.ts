import { Service } from '@angular/core';
import { injectApiClient } from '@bank/http-angular';

import type { Account, AccountFilter } from '../../../domain/models/account.model';
import { AccountsRepository } from '../../../domain/ports/accounts.repository';
import type { AccountDto } from '../dto/account.dto';
import { mapAccountDto } from '../mappers/account.mapper';

/**
 * Driven HTTP adapter implementing the `AccountsRepository` domain port using
 * `@bank/http-angular`'s base `injectApiClient()` (no implicit cache layer).
 */
@Service({ autoProvided: false })
export class HttpAccountsRepository extends AccountsRepository {
    private readonly http = injectApiClient();

    override async findAll(filter?: AccountFilter, signal?: AbortSignal): Promise<Account[]> {
        const { data } = await this.http.get<AccountDto[]>('/accounts', {
            params: {
                status: filter?.status,
                currency: filter?.currency,
            },
            signal,
        });
        return data.map(mapAccountDto);
    }

    override async findById(id: string, signal?: AbortSignal): Promise<Account> {
        const { data } = await this.http.get<AccountDto>(`/accounts/${id}`, { signal });
        return mapAccountDto(data);
    }

    override async updateAlias(id: string, alias: string): Promise<Account> {
        const { data } = await this.http.put<AccountDto, { alias: string }>(`/accounts/${id}`, { alias });
        return mapAccountDto(data);
    }

    override async resetDemoData(): Promise<void> {
        await this.http.post<void>('/reset');
    }
}
