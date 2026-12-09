import type { Account } from '../../../domain/models/account.model';
import type { AccountDto } from '../dto/account.dto';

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
        typeof raw['cci'] === 'string' &&
        typeof raw['owner'] === 'string' &&
        (raw['currency'] === 'PEN' || raw['currency'] === 'USD') &&
        Number.isFinite(Number(raw['balance'])) &&
        Number.isFinite(Number(raw['availableBalance'])) &&
        (raw['status'] === 'ACTIVE' || raw['status'] === 'BLOCKED') &&
        typeof raw['updatedAt'] === 'string'
    );
}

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

/**
 * Runtime-validated response parser for `ApiClient` `options.parse`.
 * Any contract mismatch throws so the HTTP core normalizes it to `PARSE_ERROR`
 * with full `correlationId`, `errorMapper`, and global `onError` observability.
 */
export function parseAccount(raw: unknown): Account {
    if (!isAccountDto(raw)) {
        throw new Error('Invalid account payload received from API');
    }
    return mapAccountDto(raw);
}

/** Runtime-validated list parser for `GET /accounts`. */
export function parseAccounts(raw: unknown): Account[] {
    console.log(raw);
    if (!Array.isArray(raw)) {
        throw new Error('Invalid accounts list payload received from API');
    }
    return raw.map(parseAccount);
}
