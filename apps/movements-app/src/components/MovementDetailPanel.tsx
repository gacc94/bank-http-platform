import { useMutation, useResource } from '@bank/http-react';

import { formatDate, formatMoney, type Movement } from '../models/movement';

interface MovementDetailPanelProps {
    readonly movementId: string | null;
    readonly onDeleted: () => void;
}

export function MovementDetailPanel({ movementId, onDeleted }: MovementDetailPanelProps) {
    const detail = useResource<Movement>(movementId ? `/movements/${movementId}` : null);

    const deleteMovement = useMutation<string, void>({
        request: (id) => ({
            url: `/movements/${id}`,
            method: 'DELETE',
        }),
        invalidates: ['/movements'],
        onSuccess: () => {
            onDeleted();
        },
    });

    if (!movementId) {
        return (
            <section className="card">
                <h2>Detalle de movimiento</h2>
                <p className="empty-state">Selecciona un movimiento del listado para consultar su detalle.</p>
            </section>
        );
    }

    return (
        <section className="card">
            <div className="section-header">
                <h2>Detalle de movimiento</h2>
                <button type="button" className="btn" disabled={detail.isFetching} onClick={() => void detail.reload()}>
                    {detail.isFetching ? 'Actualizando...' : 'Refrescar'}
                </button>
            </div>

            {detail.isLoading ? (
                <div className="skeleton-row" aria-busy="true" />
            ) : detail.error ? (
                <div className="error-banner" role="alert">
                    <div>
                        <strong>{detail.error.code}</strong> — {detail.error.message}
                        {detail.error.correlationId && (
                            <div className="meta-ref">Correlation ID: {detail.error.correlationId}</div>
                        )}
                    </div>
                    <button type="button" className="btn btn-primary" onClick={() => void detail.reload()}>
                        Reintentar
                    </button>
                </div>
            ) : detail.data ? (
                <>
                    <div className="movement-title">{detail.data.description}</div>
                    <dl className="detail-dl">
                        <div>
                            <dt>ID Operación</dt>
                            <dd className="meta-ref">{detail.data.id}</dd>
                        </div>
                        <div>
                            <dt>Cuenta</dt>
                            <dd className="meta-ref">{detail.data.accountId}</dd>
                        </div>
                        <div>
                            <dt>Monto</dt>
                            <dd className={detail.data.type === 'CREDIT' ? 'amount-credit' : 'amount-debit'}>
                                {formatMoney(detail.data.amount, detail.data.currency, detail.data.type)}
                            </dd>
                        </div>
                        <div>
                            <dt>Fecha</dt>
                            <dd>{formatDate(detail.data.date)}</dd>
                        </div>
                    </dl>

                    <button
                        type="button"
                        className="btn btn-danger"
                        disabled={deleteMovement.isPending}
                        onClick={() => deleteMovement.mutate(detail.data!.id)}
                    >
                        {deleteMovement.isPending ? 'Eliminando...' : 'Eliminar movimiento (DELETE)'}
                    </button>

                    {deleteMovement.error && (
                        <div className="error-banner" role="alert" style={{ marginTop: '0.75rem' }}>
                            {deleteMovement.error.message}
                        </div>
                    )}
                </>
            ) : null}
        </section>
    );
}
