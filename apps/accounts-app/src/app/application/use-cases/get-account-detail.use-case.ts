import { Injectable, inject } from '@angular/core';

import type { Account } from '../../domain/models/account.model';
import { AccountsRepository } from '../../domain/ports/accounts.repository';

@Injectable({ providedIn: 'root' })
export class GetAccountDetailUseCase {
    private readonly repository = inject(AccountsRepository);

    execute(id: string, signal?: AbortSignal): Promise<Account> {
        return this.repository.findById(id, signal);
    }
}
