export interface AccountDto {
    readonly id: string;
    readonly alias: string;
    readonly number: string;
    readonly currency: 'PEN' | 'USD';
    readonly balance: number;
    readonly availableBalance: number;
    readonly status: 'ACTIVE' | 'BLOCKED';
}

export interface MovementDto {
    readonly id: string;
    readonly accountId: string;
    readonly type: 'DEBIT' | 'CREDIT';
    readonly amount: number;
    readonly currency: 'PEN' | 'USD';
    readonly description: string;
    readonly date: string;
}
