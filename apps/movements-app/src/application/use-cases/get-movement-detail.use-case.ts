import type { Movement } from '../../domain/models/movement.model';
import type { MovementsRepository } from '../../domain/ports/movements.repository';

export interface GetMovementDetailUseCase {
    execute(id: string, signal?: AbortSignal): Promise<Movement>;
}

export function createGetMovementDetailUseCase(repository: MovementsRepository): GetMovementDetailUseCase {
    return {
        execute: (id: string, signal?: AbortSignal) => repository.getMovementById(id, signal),
    };
}
