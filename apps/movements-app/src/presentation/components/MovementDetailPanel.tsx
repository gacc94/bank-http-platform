import { isHttpError, type HttpError } from '@bank-http/react';
import { useEffect, useRef, useState } from 'react';

import { formatDate, formatMoney, type Movement } from '../../domain/models/movement.model';
import { useMovementsDependencies } from '../context/MovementsDependenciesContext';

interface MovementDetailPanelProps {
    readonly movementId: string | null;
    readonly onDeleted: () => void;
}

interface MovementDetailContentProps {
    readonly movementId: string;
    readonly onDeleted: () => void;
}

function MovementDetailContent({ movementId, onDeleted }: MovementDetailContentProps) {
    const { useCases, simulation } = useMovementsDependencies();

    const [detail, setDetail] = useState<Movement | null>(null);
    const [error, setError] = useState<HttpError | null>(null);
    const [isFetching, setIsFetching] = useState(true);

    const [isDeleting, setIsDeleting] = useState(false);
    const [deleteError, setDeleteError] = useState<HttpError | null>(null);
    const reloadRef = useRef<() => void>(() => undefined);

    useEffect(() => {
        let controller: AbortController | null = null;

        const run = async () => {
            controller?.abort();
            const current = new AbortController();
            controller = current;

            setIsFetching(true);
            setError(null);
            setDeleteError(null);
            try {
                const found = await useCases.getMovementDetail.execute(movementId, current.signal);
                if (!current.signal.aborted) {
                    setDetail(found);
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

        return () => {
            controller?.abort();
        };
    }, [useCases, movementId]);

    const handleDelete = async (id: string) => {
        setIsDeleting(true);
        setDeleteError(null);
        try {
            await useCases.deleteMovement.execute(id);
            simulation.notifyRefresh();
            onDeleted();
        } catch (err) {
            if (isHttpError(err)) {
                setDeleteError(err);
            }
        } finally {
            setIsDeleting(false);
        }
    };

    const isLoading = isFetching && detail === null;

    return (
        <section className="card">
            <div className="section-header">
                <h2>Detalle de movimiento</h2>
                <button type="button" className="btn" disabled={isFetching} onClick={() => reloadRef.current()}>
                    {isFetching ? 'Actualizando...' : 'Refrescar'}
                </button>
            </div>

            {isLoading ? (
                <div className="skeleton-row" aria-busy="true" />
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
            ) : detail ? (
                <>
                    <div className="movement-title">{detail.description}</div>
                    <dl className="detail-dl">
                        <div>
                            <dt>ID Operación</dt>
                            <dd className="meta-ref">{detail.id}</dd>
                        </div>
                        <div>
                            <dt>Cuenta</dt>
                            <dd className="meta-ref">{detail.accountId}</dd>
                        </div>
                        <div>
                            <dt>Monto</dt>
                            <dd className={detail.type === 'CREDIT' ? 'amount-credit' : 'amount-debit'}>
                                {formatMoney(detail.amount, detail.currency, detail.type)}
                            </dd>
                        </div>
                        <div>
                            <dt>Fecha</dt>
                            <dd>{formatDate(detail.date)}</dd>
                        </div>
                    </dl>

                    <button
                        type="button"
                        className="btn btn-danger"
                        disabled={isDeleting}
                        onClick={() => void handleDelete(detail.id)}
                    >
                        {isDeleting ? 'Eliminando...' : 'Eliminar movimiento (DELETE)'}
                    </button>

                    {deleteError && (
                        <div className="error-banner" role="alert" style={{ marginTop: '0.75rem' }}>
                            {deleteError.message}
                        </div>
                    )}
                </>
            ) : null}
        </section>
    );
}

export function MovementDetailPanel({ movementId, onDeleted }: MovementDetailPanelProps) {
    if (!movementId) {
        return (
            <section className="card">
                <h2>Detalle de movimiento</h2>
                <p className="empty-state">Selecciona un movimiento del listado para consultar su detalle.</p>
            </section>
        );
    }

    return <MovementDetailContent key={movementId} movementId={movementId} onDeleted={onDeleted} />;
}
