import { useResource } from '@bank/http-react';
import { useState } from 'react';

import { formatDate, formatMoney, type Account, type Movement, type MovementType } from '../models/movement';

interface MovementsListProps {
    readonly selectedId: string | null;
    readonly onSelect: (id: string) => void;
}

export function MovementsList({ selectedId, onSelect }: MovementsListProps) {
    const [accountFilter, setAccountFilter] = useState('');
    const [typeFilter, setTypeFilter] = useState<'' | MovementType>('');

    const accounts = useResource<Account[]>('/accounts');
    const movements = useResource<Movement[]>({
        url: '/movements',
        params: {
            accountId: accountFilter || undefined,
            type: typeFilter || undefined,
        },
    });

    return (
        <section className="card">
            <div className="section-header">
                <div>
                    <h1>Movimientos</h1>
                    <p className="subtitle">
                        Consulta reactiva con <code>useResource</code> y filtros por cuenta/tipo vía{' '}
                        <code>@bank/http-react</code>.
                    </p>
                </div>

                <div className="filters">
                    <label className="field">
                        <span>Cuenta</span>
                        <select value={accountFilter} onChange={(e) => setAccountFilter(e.target.value)}>
                            <option value="">Todas</option>
                            {(accounts.data ?? []).map((acc) => (
                                <option key={acc.id} value={acc.id}>
                                    {acc.alias}
                                </option>
                            ))}
                        </select>
                    </label>

                    <label className="field">
                        <span>Tipo</span>
                        <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value as '' | MovementType)}>
                            <option value="">Todos</option>
                            <option value="DEBIT">Débitos</option>
                            <option value="CREDIT">Créditos</option>
                        </select>
                    </label>

                    <button
                        type="button"
                        className="btn"
                        disabled={movements.isFetching}
                        onClick={() => void movements.reload()}
                    >
                        {movements.isFetching ? 'Actualizando...' : 'Recargar'}
                    </button>
                </div>
            </div>

            {movements.isLoading ? (
                <div className="movement-list" aria-busy="true">
                    <div className="skeleton-row" />
                    <div className="skeleton-row" />
                    <div className="skeleton-row" />
                </div>
            ) : movements.error ? (
                <div className="error-banner" role="alert">
                    <div>
                        <strong>{movements.error.code}</strong> — {movements.error.message}
                        {movements.error.correlationId && (
                            <div className="meta-ref">Correlation ID: {movements.error.correlationId}</div>
                        )}
                    </div>
                    <button type="button" className="btn btn-primary" onClick={() => void movements.reload()}>
                        Reintentar
                    </button>
                </div>
            ) : movements.data && movements.data.length === 0 ? (
                <div className="empty-state">No hay movimientos para los filtros seleccionados.</div>
            ) : (
                <div className="movement-list">
                    {(movements.data ?? []).map((movement) => (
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
