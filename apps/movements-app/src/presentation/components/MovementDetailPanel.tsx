import { isHttpError, type HttpError } from '@bank-http/react';
import { useEffect, useRef, useState } from 'react';

import { formatDate, formatMoney, type Movement } from '../../domain/models/movement.model';
import { useMovementsDependencies } from '../context/MovementsDependenciesContext';

interface MovementDetailPanelProps {
    readonly movementId: string;
    readonly onBack: () => void;
    readonly onDeleted: () => void;
}

interface MovementDetailContentProps {
    readonly movementId: string;
    readonly onBack: () => void;
    readonly onDeleted: () => void;
}

function MovementDetailContent({ movementId, onBack, onDeleted }: MovementDetailContentProps) {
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
        <>
            <div className="back-row">
                <button type="button" className="btn" onClick={onBack}>
                    &larr; Volver a movimientos
                </button>
                <button type="button" className="btn" disabled={isFetching} onClick={() => reloadRef.current()}>
                    {isFetching ? 'Actualizando...' : 'Refrescar detalle'}
                </button>
            </div>

            <section className="card">
                {isLoading ? (
                    <div className="skeleton-row" aria-busy="true" />
                ) : error ? (
                    <div className="error-banner" role="alert">
                        <div>
                            <strong>{error.code}</strong> ({error.status ?? 'RED'}) — {error.message}
                            {error.correlationId && (
                                <div className="meta-ref">Correlation ID: {error.correlationId}</div>
                            )}
                        </div>
                        <button type="button" className="btn btn-primary" onClick={() => reloadRef.current()}>
                            Reintentar
                        </button>
                    </div>
                ) : detail ? (
                    <>
                        <div className="section-header">
                            <div>
                                <h1>{detail.description}</h1>
                                <p className="subtitle">Detalle de operación bancaria</p>
                            </div>
                            <span className={`badge ${detail.type === 'CREDIT' ? 'badge-credit' : 'badge-debit'}`}>
                                {detail.type === 'CREDIT' ? 'Abono' : 'Cargo'}
                            </span>
                        </div>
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
        </>
    );
}

export function MovementDetailPanel({ movementId, onBack, onDeleted }: MovementDetailPanelProps) {
    return <MovementDetailContent key={movementId} movementId={movementId} onBack={onBack} onDeleted={onDeleted} />;
}
