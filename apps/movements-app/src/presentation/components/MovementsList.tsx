import { isHttpError, type HttpError } from '@bank-http/react';
import { useEffect, useRef, useState } from 'react';

import { formatDate, formatMoney, type Movement, type MovementType } from '../../domain/models/movement.model';
import { useMovementsDependencies } from '../context/MovementsDependenciesContext';
import { useAccountsOptions } from '../hooks/useAccountsOptions';
import { runViewTransition } from '../utils/view-transition';

interface MovementsListProps {
    readonly selectedId: string | null;
    readonly onSelect: (id: string) => void;
}

export function MovementsList({ selectedId, onSelect }: MovementsListProps) {
    const { useCases, simulation } = useMovementsDependencies();
    const accounts = useAccountsOptions();

    const [accountFilter, setAccountFilter] = useState('');
    const [typeFilter, setTypeFilter] = useState<'' | MovementType>('');

    const [movements, setMovements] = useState<Movement[] | null>(null);
    const [error, setError] = useState<HttpError | null>(null);
    const [isFetching, setIsFetching] = useState(true);
    const reloadRef = useRef<() => void>(() => undefined);

    useEffect(() => {
        let controller: AbortController | null = null;

        const run = async () => {
            controller?.abort();
            const current = new AbortController();
            controller = current;

            setIsFetching(true);
            setError(null);
            try {
                const list = await useCases.listMovements.execute(
                    {
                        accountId: accountFilter || undefined,
                        type: typeFilter || undefined,
                    },
                    current.signal,
                );
                if (!current.signal.aborted) {
                    setMovements(list);
                }
            } catch (err) {
                if (current.signal.aborted || (isHttpError(err) && err.code === 'ABORTED_ERROR')) {
                    return;
                }
                if (isHttpError(err)) {
                    setError(err);
                }
            } finally {
                if (!current.signal.aborted) {
                    setIsFetching(false);
                }
            }
        };

        reloadRef.current = () => {
            void run();
        };
        void run();

        const unsubscribe = simulation.subscribeRefresh(() => {
            void run();
        });

        return () => {
            unsubscribe();
            controller?.abort();
        };
    }, [useCases, simulation, accountFilter, typeFilter]);

    const isLoading = isFetching && movements === null;

    return (
        <section className="card">
            <div className="section-header">
                <div>
                    <h1>Movimientos</h1>
                    <p className="subtitle">
                        Arquitectura hexagonal con <code>useApiClient()</code> en repositorio HTTP y casos de uso vía{' '}
                        <code>@bank-http/react</code>.
                    </p>
                </div>

                <div className="filters">
                    <label className="field">
                        <span>Cuenta</span>
                        <select
                            value={accountFilter}
                            onChange={(e) => {
                                const nextAccount = e.target.value;
                                runViewTransition(() => setAccountFilter(nextAccount));
                            }}
                        >
                            <option value="">Todas</option>
                            {accounts.map((acc) => (
                                <option key={acc.id} value={acc.id}>
                                    {acc.alias}
                                </option>
                            ))}
                        </select>
                    </label>

                    <label className="field">
                        <span>Tipo</span>
                        <select
                            value={typeFilter}
                            onChange={(e) => {
                                const nextType = e.target.value as '' | MovementType;
                                runViewTransition(() => setTypeFilter(nextType));
                            }}
                        >
                            <option value="">Todos</option>
                            <option value="DEBIT">Débitos</option>
                            <option value="CREDIT">Créditos</option>
                        </select>
                    </label>

                    <button type="button" className="btn" disabled={isFetching} onClick={() => reloadRef.current()}>
                        {isFetching ? 'Actualizando...' : 'Recargar'}
                    </button>
                </div>
            </div>

            {isLoading ? (
                <div className="movement-list" aria-busy="true">
                    <div className="skeleton-row" />
                    <div className="skeleton-row" />
                    <div className="skeleton-row" />
                </div>
            ) : error ? (
                <div className="error-banner" role="alert">
                    <div>
                        <strong>{error.code}</strong> — {error.message}
                        {error.correlationId && <div className="meta-ref">Correlation ID: {error.correlationId}</div>}
                    </div>
                    <button type="button" className="btn btn-primary" onClick={() => reloadRef.current()}>
                        Reintentar
                    </button>
                </div>
            ) : movements && movements.length === 0 ? (
                <div className="empty-state">No hay movimientos para los filtros seleccionados.</div>
            ) : (
                <div className="movement-list">
                    {(movements ?? []).map((movement) => (
                        <button
                            key={movement.id}
                            type="button"
                            className={`movement-row ${selectedId === movement.id ? 'movement-row-selected' : ''}`}
                            onClick={() => onSelect(movement.id)}
                        >
                            <div>
                                <div className="movement-title">{movement.description}</div>
                                <div className="movement-meta">
                                    <span
                                        className={`badge ${movement.type === 'CREDIT' ? 'badge-credit' : 'badge-debit'}`}
                                    >
                                        {movement.type === 'CREDIT' ? 'Abono' : 'Cargo'}
                                    </span>{' '}
                                    · {movement.accountId} · {formatDate(movement.date)}
                                </div>
                            </div>
                            <span className={movement.type === 'CREDIT' ? 'amount-credit' : 'amount-debit'}>
                                {formatMoney(movement.amount, movement.currency, movement.type)}
                            </span>
                        </button>
                    ))}
                </div>
            )}
        </section>
    );
}
