import { Injectable, inject } from '@angular/core';

import type { Account, AccountFilter } from '../../domain/models/account.model';
import { AccountsRepository } from '../../domain/ports/accounts.repository';

@Injectable({ providedIn: 'root' })
export class ListAccountsUseCase {
    private readonly repository = inject(AccountsRepository);

    execute(filter?: AccountFilter, signal?: AbortSignal): Promise<Account[]> {
        return this.repository.findAll(filter, signal);
    }
}
