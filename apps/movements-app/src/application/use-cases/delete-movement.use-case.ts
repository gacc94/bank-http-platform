import type { MovementsRepository } from '../../domain/ports/movements.repository';

export interface DeleteMovementUseCase {
    execute(id: string): Promise<void>;
}

export function createDeleteMovementUseCase(repository: MovementsRepository): DeleteMovementUseCase {
    return {
        execute: (id: string) => repository.deleteMovement(id),
    };
}
