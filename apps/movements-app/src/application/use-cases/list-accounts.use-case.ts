import type { Account } from '../../domain/models/movement.model';
import type { MovementsRepository } from '../../domain/ports/movements.repository';

export interface ListAccountsUseCase {
    execute(signal?: AbortSignal): Promise<Account[]>;
}

export function createListAccountsUseCase(repository: MovementsRepository): ListAccountsUseCase {
    return {
        execute: (signal?: AbortSignal) => repository.listAccounts(signal),
    };
}
