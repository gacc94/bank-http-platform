import type { Movement, MovementFilter } from '../../domain/models/movement.model';
import type { MovementsRepository } from '../../domain/ports/movements.repository';

export interface ListMovementsUseCase {
    execute(filter?: MovementFilter, signal?: AbortSignal): Promise<Movement[]>;
}

export function createListMovementsUseCase(repository: MovementsRepository): ListMovementsUseCase {
    return {
        execute: (filter?: MovementFilter, signal?: AbortSignal) => repository.listMovements(filter, signal),
    };
}
