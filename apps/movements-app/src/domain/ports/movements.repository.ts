import type { Account, CreateMovementInput, Movement, MovementFilter } from '../models/movement.model';

/**
 * Driven port abstracting banking movements and account lookup access.
 * Domain and application layers depend exclusively on this contract, never on
 * React or concrete HTTP infrastructure adapters.
 */
export interface MovementsRepository {
    listAccounts(signal?: AbortSignal): Promise<Account[]>;
    listMovements(filter?: MovementFilter, signal?: AbortSignal): Promise<Movement[]>;
    getMovementById(id: string, signal?: AbortSignal): Promise<Movement>;
    createMovement(input: CreateMovementInput): Promise<Movement>;
    deleteMovement(id: string): Promise<void>;
    resetDemoData(): Promise<void>;
}
