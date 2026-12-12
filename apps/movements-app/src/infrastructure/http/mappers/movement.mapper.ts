import * as z from 'zod/mini';

import type { Account, Movement } from '../../../domain/models/movement.model';
import type { AccountDto, MovementDto } from '../dto/movement.dto';

const finiteAmountSchema = z
    .pipe(
        z.union([z.number(), z.string().check(z.trim(), z.minLength(1))]),
        z.transform((value) => Number(value)),
    )
    .check(z.refine((value) => Number.isFinite(value), 'Expected a finite numeric amount'));

const accountDtoSchema = z.object({
    id: z.string(),
    alias: z.string(),
    number: z.string(),
    currency: z.enum(['PEN', 'USD']),
    balance: finiteAmountSchema,
    availableBalance: finiteAmountSchema,
    status: z.enum(['ACTIVE', 'BLOCKED']),
});

const movementDtoSchema = z.object({
    id: z.string(),
    accountId: z.string(),
    type: z.enum(['DEBIT', 'CREDIT']),
    amount: finiteAmountSchema,
    currency: z.enum(['PEN', 'USD']),
    description: z.string(),
    date: z.string(),
});

/** Anti-Corruption Layer translating raw REST account DTOs into domain entities. */
export function mapAccountDto(dto: AccountDto): Account {
    return {
        id: dto.id,
        alias: dto.alias,
        number: dto.number,
        currency: dto.currency,
        balance: dto.balance,
        availableBalance: dto.availableBalance,
        status: dto.status,
    };
}

/** Anti-Corruption Layer translating raw REST movement DTOs into domain entities. */
export function mapMovementDto(dto: MovementDto): Movement {
    return {
        id: dto.id,
        accountId: dto.accountId,
        type: dto.type,
        amount: dto.amount,
        currency: dto.currency,
        description: dto.description,
        date: dto.date,
    };
}

/** Zod v4 (`zod/mini`) Standard Schema v1 validator/mapper for account responses. */
export const accountSchema = z.pipe(accountDtoSchema, z.transform(mapAccountDto));

/** Standard Schema v1 list validator/mapper for `GET /accounts`. */
export const accountsSchema = z.array(accountSchema);

/**
 * Zod v4 (`zod/mini`) Standard Schema v1 validator/mapper passed directly to
 * `options.parse`. Any contract mismatch is normalized by `@bank-http/core` to
 * `PARSE_ERROR` with `outcome: 'succeeded'`, `correlationId`, and zero PII leakage.
 */
export const movementSchema = z.pipe(movementDtoSchema, z.transform(mapMovementDto));

/** Standard Schema v1 list validator/mapper for `GET /movements`. */
export const movementsSchema = z.array(movementSchema);
