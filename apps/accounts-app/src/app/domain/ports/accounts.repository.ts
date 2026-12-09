import type { Account, AccountFilter } from '../models/account.model';

/**
 * Driven port abstracting banking account persistence/remote access.
 * Domain and application layers depend exclusively on this contract, never on
 * HTTP details or concrete infrastructure adapters.
 */
export abstract class AccountsRepository {
    abstract findAll(filter?: AccountFilter, signal?: AbortSignal): Promise<Account[]>;
    abstract findById(id: string, signal?: AbortSignal): Promise<Account>;
    abstract updateAlias(id: string, alias: string): Promise<Account>;
    abstract resetDemoData(): Promise<void>;
}
