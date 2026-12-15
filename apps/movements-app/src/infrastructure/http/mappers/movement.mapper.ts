import * as v from 'valibot';

import type { Account, Movement } from '../../../domain/models/movement.model';
import type { AccountDto, MovementDto } from '../dto/movement.dto';

const finiteAmountSchema = v.pipe(
    v.union([v.number(), v.pipe(v.string(), v.trim(), v.minLength(1))]),
    v.transform((value) => Number(value)),
    v.check((value) => Number.isFinite(value), 'Expected a finite numeric amount'),
);

const accountDtoSchema = v.object({
    id: v.string(),
    alias: v.string(),
    number: v.string(),
    currency: v.picklist(['PEN', 'USD']),
    balance: finiteAmountSchema,
    availableBalance: finiteAmountSchema,
    status: v.picklist(['ACTIVE', 'BLOCKED']),
});

const movementDtoSchema = v.object({
    id: v.string(),
    accountId: v.string(),
    type: v.picklist(['DEBIT', 'CREDIT']),
    amount: finiteAmountSchema,
    currency: v.picklist(['PEN', 'USD']),
    description: v.string(),
    date: v.string(),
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

/** Valibot v1 Standard Schema v1 validator/mapper for account responses. */
export const accountSchema = v.pipe(accountDtoSchema, v.transform(mapAccountDto));

/** Standard Schema v1 list validator/mapper for `GET /accounts`. */
export const accountsSchema = v.array(accountSchema);

/**
 * Valibot v1 Standard Schema v1 validator/mapper passed directly to
 * `options.parse`. Any contract mismatch is normalized by `@bank-http/core` to
 * `PARSE_ERROR` with `outcome: 'succeeded'`, `correlationId`, and zero PII leakage.
 */
export const movementSchema = v.pipe(movementDtoSchema, v.transform(mapMovementDto));

/** Standard Schema v1 list validator/mapper for `GET /movements`. */
export const movementsSchema = v.array(movementSchema);
