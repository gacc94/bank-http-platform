import { encodePath, type ApiClient } from '@bank-http/react';

import type { Account, CreateMovementInput, Movement, MovementFilter } from '../../../domain/models/movement.model';
import type { MovementsRepository } from '../../../domain/ports/movements.repository';
import { parseAccounts, parseMovement, parseMovements } from '../mappers/movement.mapper';

/**
 * Driven HTTP adapter implementing the `MovementsRepository` domain port using
 * `@bank-http/react`'s base `ApiClient` with in-pipeline `parse` validation
 * and `encodePath` segment encoding.
 */
export function createHttpMovementsRepository(api: ApiClient): MovementsRepository {
    return {
        async listAccounts(signal?: AbortSignal): Promise<Account[]> {
            const { data } = await api.get('/accounts', {
                signal,
                parse: parseAccounts,
            });
            return data;
        },

        async listMovements(filter?: MovementFilter, signal?: AbortSignal): Promise<Movement[]> {
            const { data } = await api.get('/movements', {
                params: {
                    accountId: filter?.accountId,
                    type: filter?.type,
                },
                signal,
                parse: parseMovements,
            });
            return data;
        },

        async getMovementById(id: string, signal?: AbortSignal): Promise<Movement> {
            const { data } = await api.get(encodePath`/movements/${id}`, {
                signal,
                parse: parseMovement,
            });
            return data;
        },

        async createMovement(input: CreateMovementInput): Promise<Movement> {
            const { data } = await api.post<Movement, CreateMovementInput>('/movements', input, {
                parse: parseMovement,
            });
            return data;
        },

        async deleteMovement(id: string): Promise<void> {
            await api.delete<void>(encodePath`/movements/${id}`);
        },

        async resetDemoData(): Promise<void> {
            await api.post<void>('/reset');
        },
    };
}
