export type Currency = 'PEN' | 'USD';
export type AccountStatus = 'ACTIVE' | 'BLOCKED';

export interface Account {
    readonly id: string;
    readonly alias: string;
    readonly number: string;
    readonly cci: string;
    readonly owner: string;
    readonly currency: Currency;
    readonly balance: number;
    readonly availableBalance: number;
    readonly status: AccountStatus;
    readonly updatedAt: string;
}

export interface AccountFilter {
    readonly status?: AccountStatus;
    readonly currency?: Currency;
}

export function formatMoney(amount: number, currency: Currency): string {
    const symbol = currency === 'PEN' ? 'S/' : 'US$';
    return `${symbol} ${amount.toLocaleString('es-PE', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
    })}`;
}
