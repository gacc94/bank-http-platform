import * as z from 'zod/mini';

import type { Account } from '../../../domain/models/account.model';
import type { AccountDto } from '../dto/account.dto';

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
    cci: z.string(),
    owner: z.string(),
    currency: z.enum(['PEN', 'USD']),
    balance: finiteAmountSchema,
    availableBalance: finiteAmountSchema,
    status: z.enum(['ACTIVE', 'BLOCKED']),
    updatedAt: z.string(),
});

/**
 * Anti-Corruption Layer translating raw REST DTOs from `@bank/mock-api` into
 * clean domain `Account` entities.
 */
export function mapAccountDto(dto: AccountDto): Account {
    return {
        id: dto.id,
        alias: dto.alias,
        number: dto.number,
        cci: dto.cci,
        owner: dto.owner,
        currency: dto.currency,
        balance: dto.balance,
        availableBalance: dto.availableBalance,
        status: dto.status,
        updatedAt: dto.updatedAt,
    };
}

/**
 * Zod v4 (`zod/mini`) Standard Schema v1 validator/mapper passed directly to
 * `options.parse`. Any contract mismatch is normalized by `@bank-http/core` to
 * `PARSE_ERROR` with `outcome: 'succeeded'`, `correlationId`, and zero PII leakage.
 */
export const accountSchema = z.pipe(accountDtoSchema, z.transform(mapAccountDto));

/** Standard Schema v1 list validator/mapper for `GET /accounts`. */
export const accountsSchema = z.array(accountSchema);
