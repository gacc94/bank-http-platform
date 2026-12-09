import { Injectable, inject } from '@angular/core';

import { AccountsRepository } from '../../domain/ports/accounts.repository';

@Injectable({ providedIn: 'root' })
export class ResetDemoDataUseCase {
    private readonly repository = inject(AccountsRepository);

    execute(): Promise<void> {
        return this.repository.resetDemoData();
    }
}
