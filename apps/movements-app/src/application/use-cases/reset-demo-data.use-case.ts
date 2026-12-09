import type { MovementsRepository } from '../../domain/ports/movements.repository';

export interface ResetDemoDataUseCase {
    execute(): Promise<void>;
}

export function createResetDemoDataUseCase(repository: MovementsRepository): ResetDemoDataUseCase {
    return {
        execute: () => repository.resetDemoData(),
    };
}
