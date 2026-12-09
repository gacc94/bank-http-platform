export interface AccountDto {
    readonly id: string;
    readonly alias: string;
    readonly number: string;
    readonly cci: string;
    readonly owner: string;
    readonly currency: 'PEN' | 'USD';
    readonly balance: number;
    readonly availableBalance: number;
    readonly status: 'ACTIVE' | 'BLOCKED';
    readonly updatedAt: string;
}
