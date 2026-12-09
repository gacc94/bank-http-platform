import type { Account, Movement } from '../../../domain/models/movement.model';
import type { AccountDto, MovementDto } from '../dto/movement.dto';

/** Anti-Corruption Layer translating raw REST account DTOs into domain entities. */
export function mapAccountDto(dto: AccountDto): Account {
    return {
        id: dto.id,
        alias: dto.alias,
        number: dto.number,
        currency: dto.currency,
        balance: Number(dto.balance),
        availableBalance: Number(dto.availableBalance),
        status: dto.status,
    };
}

/** Anti-Corruption Layer translating raw REST movement DTOs into domain entities. */
export function mapMovementDto(dto: MovementDto): Movement {
    return {
        id: dto.id,
        accountId: dto.accountId,
        type: dto.type,
        amount: Number(dto.amount),
        currency: dto.currency,
        description: dto.description,
        date: dto.date,
    };
}
