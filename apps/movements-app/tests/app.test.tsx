import type { HttpTransport, RawResponse } from '@bank/http-react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { App } from '../src/App';
import type { Account, Movement } from '../src/models/movement';
import { SimulationStore, createMovementsPlatformClient } from '../src/platform';

const MOCK_ACCOUNTS: Account[] = [
    {
        id: 'acc-101',
        alias: 'Cuenta Sueldo Soles',
        number: '191-98451230-0-41',
        currency: 'PEN',
        balance: 8450.75,
        availableBalance: 8320.75,
        status: 'ACTIVE',
    },
];

describe('MovementsApp', () => {
    it('loads movements list, registers a new movement via POST, and refreshes the list automatically', async () => {
        const movements: Movement[] = [
            {
                id: 'mov-1001',
                accountId: 'acc-101',
                type: 'CREDIT',
                amount: 6500,
                currency: 'PEN',
                description: 'Abono haberes mensual',
                date: '2026-12-01T12:00:00.000Z',
            },
        ];

        const transport: HttpTransport = {
            send: async (req): Promise<RawResponse> => {
                const pathname = new URL(req.url).pathname;
                if (req.method === 'GET' && pathname.endsWith('/accounts')) {
                    return { status: 200, ok: true, headers: new Headers(), data: MOCK_ACCOUNTS };
                }
                if (req.method === 'GET' && pathname.endsWith('/movements')) {
                    return { status: 200, ok: true, headers: new Headers(), data: [...movements] };
                }
                if (req.method === 'GET' && pathname.includes('/movements/')) {
                    const id = pathname.split('/').at(-1);
                    const found = movements.find((m) => m.id === id);
                    return { status: 200, ok: true, headers: new Headers(), data: found ?? null };
                }
                if (req.method === 'POST' && pathname.endsWith('/movements')) {
                    const body = req.body as {
                        accountId: string;
                        type: 'DEBIT' | 'CREDIT';
                        amount: number;
                        description: string;
                    };
                    const created: Movement = {
                        id: 'mov-1002',
                        accountId: body.accountId,
                        type: body.type,
                        amount: body.amount,
                        currency: 'PEN',
                        description: body.description,
                        date: '2026-12-08T23:00:00.000Z',
                    };
                    movements.unshift(created);
                    return { status: 201, ok: true, headers: new Headers(), data: created };
                }
                return { status: 404, ok: false, headers: new Headers(), data: { message: 'Not found' } };
            },
        };

        const simulation = new SimulationStore();
        const client = createMovementsPlatformClient(simulation, { transport });

        render(<App client={client} simulation={simulation} />);

        await waitFor(() => {
            expect(screen.getByText('Abono haberes mensual')).toBeTruthy();
        });

        const descInput = screen.getByPlaceholderText(/Pago de servicios/i);
        fireEvent.change(descInput, { target: { value: 'Pago gimnasio' } });

        const submitButton = screen.getByRole('button', { name: /Registrar movimiento/i });
        fireEvent.click(submitButton);

        await waitFor(() => {
            expect(screen.getByText(/Movimiento mov-1002 registrado/i)).toBeTruthy();
            expect(screen.getAllByText('Pago gimnasio').length).toBeGreaterThanOrEqual(1);
        });
    });

    it('renders normalized HttpError banner with correlationId and recovers on retry', async () => {
        let movementCalls = 0;
        const transport: HttpTransport = {
            send: async (req): Promise<RawResponse> => {
                const pathname = new URL(req.url).pathname;
                if (pathname.endsWith('/accounts')) {
                    return { status: 200, ok: true, headers: new Headers(), data: MOCK_ACCOUNTS };
                }
                movementCalls += 1;
                if (movementCalls <= 3) {
                    // Fail initial attempt + 2 retries
                    return {
                        status: 503,
                        ok: false,
                        headers: new Headers(),
                        data: { message: 'Unavailable' },
                    };
                }
                return {
                    status: 200,
                    ok: true,
                    headers: new Headers(),
                    data: [
                        {
                            id: 'mov-2001',
                            accountId: 'acc-101',
                            type: 'DEBIT',
                            amount: 85,
                            currency: 'PEN',
                            description: 'Pago recuperado',
                            date: '2026-12-08T10:00:00.000Z',
                        },
                    ],
                };
            },
        };

        const simulation = new SimulationStore();
        const client = createMovementsPlatformClient(simulation, {
            transport,
            correlationIdFactory: () => 'corr-mov-503',
        });

        render(<App client={client} simulation={simulation} />);

        await waitFor(
            () => {
                expect(screen.getByText(/HTTP_SERVER_ERROR/i)).toBeTruthy();
                expect(screen.getByText(/corr-mov-503/)).toBeTruthy();
            },
            { timeout: 3000 },
        );

        const retryBtn = screen.getByRole('button', { name: /Reintentar/i });
        fireEvent.click(retryBtn);

        await waitFor(() => {
            expect(screen.getByText('Pago recuperado')).toBeTruthy();
        });
    });
});
