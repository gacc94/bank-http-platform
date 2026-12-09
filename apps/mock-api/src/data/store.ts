export type Currency = 'PEN' | 'USD';
export type AccountStatus = 'ACTIVE' | 'BLOCKED';
export type MovementType = 'DEBIT' | 'CREDIT';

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

export interface Movement {
    readonly id: string;
    readonly accountId: string;
    readonly type: MovementType;
    readonly amount: number;
    readonly currency: Currency;
    readonly description: string;
    readonly date: string;
}

export interface CreateMovementInput {
    readonly accountId: string;
    readonly type: MovementType;
    readonly amount: number;
    readonly description: string;
}

export interface UpdateAccountInput {
    readonly alias?: string;
    readonly status?: AccountStatus;
}

const SEED_ACCOUNTS: readonly Account[] = [
    {
        id: 'acc-101',
        alias: 'Cuenta Sueldo Soles',
        number: '191-98451230-0-41',
        cci: '002-191-198451230041-52',
        owner: 'Gustavo Caqui',
        currency: 'PEN',
        balance: 8450.75,
        availableBalance: 8320.75,
        status: 'ACTIVE',
        updatedAt: '2026-12-08T14:30:00.000Z',
    },
    {
        id: 'acc-102',
        alias: 'Ahorro Digital Dólares',
        number: '191-77230198-1-18',
        cci: '002-191-177230198118-09',
        owner: 'Gustavo Caqui',
        currency: 'USD',
        balance: 3250.0,
        availableBalance: 3250.0,
        status: 'ACTIVE',
        updatedAt: '2026-12-07T18:15:00.000Z',
    },
    {
        id: 'acc-103',
        alias: 'Fondo Emergencia Soles',
        number: '193-45011290-0-88',
        cci: '002-193-145011290088-74',
        owner: 'Gustavo Caqui',
        currency: 'PEN',
        balance: 15200.0,
        availableBalance: 15200.0,
        status: 'ACTIVE',
        updatedAt: '2026-12-06T09:00:00.000Z',
    },
    {
        id: 'acc-104',
        alias: 'Cuenta Viajes (Bloqueada)',
        number: '194-22019482-1-03',
        cci: '002-194-122019482103-61',
        owner: 'Gustavo Caqui',
        currency: 'USD',
        balance: 420.5,
        availableBalance: 0.0,
        status: 'BLOCKED',
        updatedAt: '2026-11-28T20:10:00.000Z',
    },
];

const SEED_MOVEMENTS: readonly Movement[] = [
    {
        id: 'mov-1001',
        accountId: 'acc-101',
        type: 'CREDIT',
        amount: 6500.0,
        currency: 'PEN',
        description: 'Abono haberes mensual',
        date: '2026-12-01T12:00:00.000Z',
    },
    {
        id: 'mov-1002',
        accountId: 'acc-101',
        type: 'DEBIT',
        amount: 245.5,
        currency: 'PEN',
        description: 'Pago servicio de energía eléctrica',
        date: '2026-12-03T15:20:00.000Z',
    },
    {
        id: 'mov-1003',
        accountId: 'acc-102',
        type: 'CREDIT',
        amount: 850.0,
        currency: 'USD',
        description: 'Transferencia recibida internacional',
        date: '2026-12-04T16:45:00.000Z',
    },
    {
        id: 'mov-1004',
        accountId: 'acc-101',
        type: 'DEBIT',
        amount: 129.9,
        currency: 'PEN',
        description: 'Pago internet fibra óptica',
        date: '2026-12-05T10:15:00.000Z',
    },
    {
        id: 'mov-1005',
        accountId: 'acc-103',
        type: 'CREDIT',
        amount: 1200.0,
        currency: 'PEN',
        description: 'Aporte mensual fondo de reserva',
        date: '2026-12-06T09:00:00.000Z',
    },
    {
        id: 'mov-1006',
        accountId: 'acc-102',
        type: 'DEBIT',
        amount: 49.99,
        currency: 'USD',
        description: 'Suscripción plataforma cloud',
        date: '2026-12-07T18:15:00.000Z',
    },
];

export interface BankingStore {
    listAccounts(filters?: { status?: AccountStatus; currency?: Currency }): Account[];
    getAccount(id: string): Account | undefined;
    updateAccount(id: string, input: UpdateAccountInput): Account | undefined;
    listMovements(filters?: { accountId?: string; type?: MovementType }): Movement[];
    getMovement(id: string): Movement | undefined;
    createMovement(input: CreateMovementInput): Movement;
    deleteMovement(id: string): boolean;
    reset(): void;
}

export function createBankingStore(): BankingStore {
    let accounts: Account[] = SEED_ACCOUNTS.map((account) => ({ ...account }));
    let movements: Movement[] = SEED_MOVEMENTS.map((movement) => ({ ...movement }));
    let movementSeq = 1007;

    return {
        listAccounts(filters) {
            return accounts.filter((account) => {
                if (filters?.status && account.status !== filters.status) {
                    return false;
                }
                if (filters?.currency && account.currency !== filters.currency) {
                    return false;
                }
                return true;
            });
        },

        getAccount(id) {
            return accounts.find((account) => account.id === id);
        },

        updateAccount(id, input) {
            const index = accounts.findIndex((account) => account.id === id);
            if (index < 0) {
                return undefined;
            }
            const current = accounts[index]!;
            const updated: Account = {
                ...current,
                alias: input.alias ?? current.alias,
                status: input.status ?? current.status,
                updatedAt: new Date().toISOString(),
            };
            accounts[index] = updated;
            return updated;
        },

        listMovements(filters) {
            return movements
                .filter((movement) => {
                    if (filters?.accountId && movement.accountId !== filters.accountId) {
                        return false;
                    }
                    if (filters?.type && movement.type !== filters.type) {
                        return false;
                    }
                    return true;
                })
                .toSorted((a, b) => b.date.localeCompare(a.date));
        },

        getMovement(id) {
            return movements.find((movement) => movement.id === id);
        },

        createMovement(input) {
            const accountIndex = accounts.findIndex((account) => account.id === input.accountId);
            const account = accounts[accountIndex]!;
            const now = new Date().toISOString();
            const created: Movement = {
                id: `mov-${movementSeq++}`,
                accountId: input.accountId,
                type: input.type,
                amount: Number(input.amount.toFixed(2)),
                currency: account.currency,
                description: input.description.trim(),
                date: now,
            };

            const delta = input.type === 'CREDIT' ? created.amount : -created.amount;
            accounts[accountIndex] = {
                ...account,
                balance: Number((account.balance + delta).toFixed(2)),
                availableBalance: Number((account.availableBalance + delta).toFixed(2)),
                updatedAt: now,
            };
            movements = [created, ...movements];
            return created;
        },

        deleteMovement(id) {
            const index = movements.findIndex((movement) => movement.id === id);
            if (index < 0) {
                return false;
            }
            movements.splice(index, 1);
            return true;
        },

        reset() {
            accounts = SEED_ACCOUNTS.map((account) => ({ ...account }));
            movements = SEED_MOVEMENTS.map((movement) => ({ ...movement }));
            movementSeq = 1007;
        },
    };
}
