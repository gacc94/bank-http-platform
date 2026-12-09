export type Currency = 'PEN' | 'USD';
export type AccountStatus = 'ACTIVE' | 'BLOCKED';
export type MovementType = 'DEBIT' | 'CREDIT';

export interface Account {
    readonly id: string;
    readonly alias: string;
    readonly number: string;
    readonly currency: Currency;
    readonly balance: number;
    readonly availableBalance: number;
    readonly status: AccountStatus;
}

export interface Movement {
    readonly id: string;
    readonly accountId: string;
    readonly type: MovementType;
    readonly amount: number;
    readonly currency: Currency;
    readonly description: string;
    readonly date: string;
}

export interface MovementFilter {
    readonly accountId?: string;
    readonly type?: MovementType;
}

export interface CreateMovementInput {
    readonly accountId: string;
    readonly type: MovementType;
    readonly amount: number;
    readonly description: string;
}

export function formatMoney(amount: number, currency: Currency, type?: MovementType): string {
    const symbol = currency === 'PEN' ? 'S/' : 'US$';
    const prefix = type === 'DEBIT' ? '-' : type === 'CREDIT' ? '+' : '';
    return `${prefix}${symbol} ${amount.toLocaleString('es-PE', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
    })}`;
}

export function formatDate(isoDate: string): string {
    return new Date(isoDate).toLocaleString('es-PE', {
        dateStyle: 'medium',
        timeStyle: 'short',
    });
}
