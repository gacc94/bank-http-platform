import type { MovementsRepository } from '../../domain/ports/movements.repository';
import { createDeleteMovementUseCase, type DeleteMovementUseCase } from './delete-movement.use-case';
import { createGetMovementDetailUseCase, type GetMovementDetailUseCase } from './get-movement-detail.use-case';
import { createListAccountsUseCase, type ListAccountsUseCase } from './list-accounts.use-case';
import { createListMovementsUseCase, type ListMovementsUseCase } from './list-movements.use-case';
import { createRegisterMovementUseCase, type RegisterMovementUseCase } from './register-movement.use-case';
import { createResetDemoDataUseCase, type ResetDemoDataUseCase } from './reset-demo-data.use-case';

export interface MovementsUseCases {
    readonly listAccounts: ListAccountsUseCase;
    readonly listMovements: ListMovementsUseCase;
    readonly getMovementDetail: GetMovementDetailUseCase;
    readonly registerMovement: RegisterMovementUseCase;
    readonly deleteMovement: DeleteMovementUseCase;
    readonly resetDemoData: ResetDemoDataUseCase;
}

export function createMovementsUseCases(repository: MovementsRepository): MovementsUseCases {
    return {
        listAccounts: createListAccountsUseCase(repository),
        listMovements: createListMovementsUseCase(repository),
        getMovementDetail: createGetMovementDetailUseCase(repository),
        registerMovement: createRegisterMovementUseCase(repository),
        deleteMovement: createDeleteMovementUseCase(repository),
        resetDemoData: createResetDemoDataUseCase(repository),
    };
}
