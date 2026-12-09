import type { Account, Movement } from '../../../domain/models/movement.model';
import type { AccountDto, MovementDto } from '../dto/movement.dto';

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isAccountDto(raw: unknown): raw is AccountDto {
    if (!isRecord(raw)) {
        return false;
    }
    return (
        typeof raw['id'] === 'string' &&
        typeof raw['alias'] === 'string' &&
        typeof raw['number'] === 'string' &&
        (raw['currency'] === 'PEN' || raw['currency'] === 'USD') &&
        Number.isFinite(Number(raw['balance'])) &&
        Number.isFinite(Number(raw['availableBalance'])) &&
        (raw['status'] === 'ACTIVE' || raw['status'] === 'BLOCKED')
    );
}

function isMovementDto(raw: unknown): raw is MovementDto {
    if (!isRecord(raw)) {
        return false;
    }
    return (
        typeof raw['id'] === 'string' &&
        typeof raw['accountId'] === 'string' &&
        (raw['type'] === 'DEBIT' || raw['type'] === 'CREDIT') &&
        Number.isFinite(Number(raw['amount'])) &&
        (raw['currency'] === 'PEN' || raw['currency'] === 'USD') &&
        typeof raw['description'] === 'string' &&
        typeof raw['date'] === 'string'
    );
}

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

/** Runtime-validated account parser for `ApiClient` `options.parse`. */
export function parseAccount(raw: unknown): Account {
    if (!isAccountDto(raw)) {
        throw new Error('Invalid account payload received from API');
    }
    return mapAccountDto(raw);
}

/** Runtime-validated list parser for `GET /accounts`. */
export function parseAccounts(raw: unknown): Account[] {
    if (!Array.isArray(raw)) {
        throw new Error('Invalid accounts list payload received from API');
    }
    return raw.map(parseAccount);
}

/**
 * Runtime-validated movement parser for `ApiClient` `options.parse`.
 * Any contract mismatch throws so the HTTP core normalizes it to `PARSE_ERROR`
 * with full `correlationId`, `errorMapper`, and global `onError` observability.
 */
export function parseMovement(raw: unknown): Movement {
    if (!isMovementDto(raw)) {
        throw new Error('Invalid movement payload received from API');
    }
    return mapMovementDto(raw);
}

/** Runtime-validated list parser for `GET /movements`. */
export function parseMovements(raw: unknown): Movement[] {
    if (!Array.isArray(raw)) {
        throw new Error('Invalid movements list payload received from API');
    }
    return raw.map(parseMovement);
}
