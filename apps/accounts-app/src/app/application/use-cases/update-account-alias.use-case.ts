import { Injectable, inject } from '@angular/core';

import type { Account } from '../../domain/models/account.model';
import { AccountsRepository } from '../../domain/ports/accounts.repository';

@Injectable({ providedIn: 'root' })
export class UpdateAccountAliasUseCase {
    private readonly repository = inject(AccountsRepository);

    execute(id: string, alias: string): Promise<Account> {
        return this.repository.updateAlias(id, alias);
    }
}
