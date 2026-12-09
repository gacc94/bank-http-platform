import { Service, inject } from '@angular/core';

import type { Account } from '../../domain/models/account.model';
import { AccountsRepository } from '../../domain/ports/accounts.repository';

@Service()
export class UpdateAccountAliasUseCase {
    private readonly repository = inject(AccountsRepository);

    execute(id: string, alias: string): Promise<Account> {
        return this.repository.updateAlias(id, alias);
    }
}
