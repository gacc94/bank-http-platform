import type { Account } from '../../../domain/models/account.model';
import type { AccountDto } from '../dto/account.dto';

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
        balance: Number(dto.balance),
        availableBalance: Number(dto.availableBalance),
        status: dto.status,
        updatedAt: dto.updatedAt,
    };
}
