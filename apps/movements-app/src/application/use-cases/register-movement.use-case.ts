import type { CreateMovementInput, Movement } from '../../domain/models/movement.model';
import type { MovementsRepository } from '../../domain/ports/movements.repository';

export interface RegisterMovementUseCase {
    execute(input: CreateMovementInput): Promise<Movement>;
}

export function createRegisterMovementUseCase(repository: MovementsRepository): RegisterMovementUseCase {
    return {
        execute: (input: CreateMovementInput) => repository.createMovement(input),
    };
}
