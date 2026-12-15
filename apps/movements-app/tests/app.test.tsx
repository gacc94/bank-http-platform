import type { HttpTransport, RawResponse } from '@bank-http/react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { App } from '../src/App';
import type { Account, Movement } from '../src/domain/models/movement.model';
import type { MovementsRepository } from '../src/domain/ports/movements.repository';
import { createMovementsPlatformClient } from '../src/infrastructure/http/movements-platform.factory';
import { SimulationStore } from '../src/presentation/state/simulation.store';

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

describe('MovementsApp (Hexagonal Architecture)', () => {
    afterEach(() => {
        window.history.replaceState(null, '', '/');
    });
    it('loads movements and registers a new movement through UseCases -> HttpMovementsRepository (useApiClient)', async () => {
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

    it('maps 503 via bankingErrorMapper with correlationId and recovers on retry', async () => {
        let movementCalls = 0;
        const transport: HttpTransport = {
            send: async (req): Promise<RawResponse> => {
                const pathname = new URL(req.url).pathname;
                if (pathname.endsWith('/accounts')) {
                    return { status: 200, ok: true, headers: new Headers(), data: MOCK_ACCOUNTS };
                }
                movementCalls += 1;
                if (movementCalls <= 3) {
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
            retry: { maxAttempts: 2, baseDelayMs: 0 },
            correlationIdFactory: () => 'corr-mov-503',
        });

        render(<App client={client} simulation={simulation} />);

        await waitFor(() => {
            expect(screen.getByText(/HTTP_SERVER_ERROR/i)).toBeTruthy();
            expect(screen.getByText(/corr-mov-503/)).toBeTruthy();
            expect(screen.getByText(/no está disponible temporalmente/i)).toBeTruthy();
        });

        const retryBtn = screen.getByRole('button', { name: /Reintentar/i });
        fireEvent.click(retryBtn);

        await waitFor(() => {
            expect(screen.getByText('Pago recuperado')).toBeTruthy();
        });
    });

    it('allows substituting the MovementsRepository port with a pure in-memory fake (Hexagonal decoupling)', async () => {
        const fakeRepository: MovementsRepository = {
            listAccounts: async () => MOCK_ACCOUNTS,
            listMovements: async () => [
                {
                    id: 'mov-fake-1',
                    accountId: 'acc-101',
                    type: 'CREDIT',
                    amount: 500,
                    currency: 'PEN',
                    description: 'Movimiento desde puerto fake',
                    date: '2026-12-08T12:00:00.000Z',
                },
            ],
            getMovementById: async () => ({
                id: 'mov-fake-1',
                accountId: 'acc-101',
                type: 'CREDIT',
                amount: 500,
                currency: 'PEN',
                description: 'Movimiento desde puerto fake',
                date: '2026-12-08T12:00:00.000Z',
            }),
            createMovement: async (input) => ({
                id: 'mov-fake-2',
                ...input,
                currency: 'PEN',
                date: '2026-12-08T13:00:00.000Z',
            }),
            deleteMovement: async () => {},
            resetDemoData: async () => {},
        };

        render(<App repository={fakeRepository} simulation={new SimulationStore()} />);

        await waitFor(() => {
            expect(screen.getByText('Movimiento desde puerto fake')).toBeTruthy();
        });
    });

    it('normalizes malformed movement payloads into PARSE_ERROR with correlationId via options.parse', async () => {
        const transport: HttpTransport = {
            send: async (req): Promise<RawResponse> => {
                const pathname = new URL(req.url).pathname;
                if (pathname.endsWith('/accounts')) {
                    return { status: 200, ok: true, headers: new Headers(), data: MOCK_ACCOUNTS };
                }
                return {
                    status: 200,
                    ok: true,
                    headers: new Headers(),
                    data: [{ broken: true }],
                };
            },
        };

        const simulation = new SimulationStore();
        const client = createMovementsPlatformClient(simulation, {
            transport,
            correlationIdFactory: () => 'corr-parse-mov',
        });

        render(<App client={client} simulation={simulation} />);

        await waitFor(() => {
            expect(screen.getAllByText(/PARSE_ERROR/i).length).toBeGreaterThanOrEqual(1);
            expect(screen.getAllByText(/corr-parse-mov/).length).toBeGreaterThanOrEqual(1);
        });
    });

    it('rejects null monetary amounts via Valibot Standard Schema instead of coercing null to zero', async () => {
        const transport: HttpTransport = {
            send: async (req): Promise<RawResponse> => {
                const pathname = new URL(req.url).pathname;
                if (pathname.endsWith('/accounts')) {
                    return { status: 200, ok: true, headers: new Headers(), data: MOCK_ACCOUNTS };
                }
                return {
                    status: 200,
                    ok: true,
                    headers: new Headers(),
                    data: [
                        {
                            id: 'mov-bad-1',
                            accountId: 'acc-101',
                            type: 'DEBIT',
                            amount: null,
                            currency: 'PEN',
                            description: 'Monto nulo inválido',
                            date: '2026-12-08T10:00:00.000Z',
                        },
                    ],
                };
            },
        };

        const simulation = new SimulationStore();
        const client = createMovementsPlatformClient(simulation, {
            transport,
            correlationIdFactory: () => 'corr-null-amount',
        });

        render(<App client={client} simulation={simulation} />);

        await waitFor(() => {
            expect(screen.getAllByText(/PARSE_ERROR/i).length).toBeGreaterThanOrEqual(1);
            expect(screen.getAllByText(/corr-null-amount/).length).toBeGreaterThanOrEqual(1);
        });
    });

    it('transforms numeric string amounts via Valibot Standard Schema', async () => {
        const transport: HttpTransport = {
            send: async (req): Promise<RawResponse> => {
                const pathname = new URL(req.url).pathname;
                if (pathname.endsWith('/accounts')) {
                    return { status: 200, ok: true, headers: new Headers(), data: MOCK_ACCOUNTS };
                }
                return {
                    status: 200,
                    ok: true,
                    headers: new Headers(),
                    data: [
                        {
                            id: 'mov-str-1',
                            accountId: 'acc-101',
                            type: 'CREDIT',
                            amount: '1250.50',
                            currency: 'PEN',
                            description: 'Abono con monto en texto',
                            date: '2026-12-08T10:00:00.000Z',
                        },
                    ],
                };
            },
        };

        const simulation = new SimulationStore();
        const client = createMovementsPlatformClient(simulation, { transport });

        render(<App client={client} simulation={simulation} />);

        await waitFor(() => {
            expect(screen.getByText('Abono con monto en texto')).toBeTruthy();
            expect(screen.getByText(/\+S\/\s*1,250\.50/)).toBeTruthy();
        });
    });

    it('uses document.startViewTransition when supported on movement selection', async () => {
        const startViewTransition = vi.fn<(cb: () => void) => { finished: Promise<void> }>((cb) => {
            cb();
            return { finished: Promise.resolve() };
        });
        const original = (document as { startViewTransition?: unknown }).startViewTransition;
        Object.defineProperty(document, 'startViewTransition', {
            value: startViewTransition,
            configurable: true,
            writable: true,
        });

        try {
            const fakeRepository: MovementsRepository = {
                listAccounts: async () => MOCK_ACCOUNTS,
                listMovements: async () => [
                    {
                        id: 'mov-vt-1',
                        accountId: 'acc-101',
                        type: 'CREDIT',
                        amount: 320,
                        currency: 'PEN',
                        description: 'Transferencia con transición',
                        date: '2026-12-08T12:00:00.000Z',
                    },
                ],
                getMovementById: async () => ({
                    id: 'mov-vt-1',
                    accountId: 'acc-101',
                    type: 'CREDIT',
                    amount: 320,
                    currency: 'PEN',
                    description: 'Transferencia con transición',
                    date: '2026-12-08T12:00:00.000Z',
                }),
                createMovement: async (input) => ({
                    id: 'mov-vt-2',
                    ...input,
                    currency: 'PEN',
                    date: '2026-12-08T13:00:00.000Z',
                }),
                deleteMovement: async () => {},
                resetDemoData: async () => {},
            };

            render(<App repository={fakeRepository} simulation={new SimulationStore()} />);

            const row = await screen.findByText('Transferencia con transición');
            fireEvent.click(row);

            await waitFor(() => {
                expect(startViewTransition).toHaveBeenCalledTimes(1);
                expect(window.location.pathname).toBe('/movements/mov-vt-1');
                expect(screen.getByText('mov-vt-1')).toBeTruthy();
                expect(screen.getByRole('button', { name: /Volver a movimientos/i })).toBeTruthy();
            });

            fireEvent.click(screen.getByRole('button', { name: /Volver a movimientos/i }));

            await waitFor(() => {
                expect(startViewTransition).toHaveBeenCalledTimes(2);
                expect(window.location.pathname).toBe('/movements');
                expect(screen.getByText('Transferencia con transición')).toBeTruthy();
            });
        } finally {
            if (original === undefined) {
                Reflect.deleteProperty(document, 'startViewTransition');
            } else {
                Object.defineProperty(document, 'startViewTransition', {
                    value: original,
                    configurable: true,
                    writable: true,
                });
            }
        }
    });
});
