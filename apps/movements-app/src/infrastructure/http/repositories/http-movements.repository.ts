import type { ApiClient } from '@bank/http-react';

import type { Account, CreateMovementInput, Movement, MovementFilter } from '../../../domain/models/movement.model';
import type { MovementsRepository } from '../../../domain/ports/movements.repository';
import type { AccountDto, MovementDto } from '../dto/movement.dto';
import { mapAccountDto, mapMovementDto } from '../mappers/movement.mapper';

/**
 * Driven HTTP adapter implementing the `MovementsRepository` domain port using
 * `@bank/http-react`'s base `ApiClient` (resolved via `useApiClient()`).
 */
export function createHttpMovementsRepository(api: ApiClient): MovementsRepository {
    return {
        async listAccounts(signal?: AbortSignal): Promise<Account[]> {
            const { data } = await api.get<AccountDto[]>('/accounts', { signal });
            return data.map(mapAccountDto);
        },

        async listMovements(filter?: MovementFilter, signal?: AbortSignal): Promise<Movement[]> {
            const { data } = await api.get<MovementDto[]>('/movements', {
                params: {
                    accountId: filter?.accountId,
                    type: filter?.type,
                },
                signal,
            });
            return data.map(mapMovementDto);
        },

        async getMovementById(id: string, signal?: AbortSignal): Promise<Movement> {
            const { data } = await api.get<MovementDto>(`/movements/${id}`, { signal });
            return mapMovementDto(data);
        },

        async createMovement(input: CreateMovementInput): Promise<Movement> {
            const { data } = await api.post<MovementDto, CreateMovementInput>('/movements', input);
            return mapMovementDto(data);
        },

        async deleteMovement(id: string): Promise<void> {
            await api.delete<void>(`/movements/${id}`);
        },

        async resetDemoData(): Promise<void> {
            await api.post<void>('/reset');
        },
    };
}
