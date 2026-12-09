import { isHttpError, type HttpError } from '@bank/http-react';
import { useState, type FormEvent } from 'react';

import { formatMoney, type Movement, type MovementType } from '../../domain/models/movement.model';
import { useMovementsDependencies } from '../context/MovementsDependenciesContext';
import { useAccountsOptions } from '../hooks/useAccountsOptions';

interface MovementFormProps {
    readonly onCreated: (movement: Movement) => void;
}

function extractFieldErrors(details: unknown): Record<string, string> {
    if (typeof details === 'object' && details !== null && 'errors' in details) {
        const errors = (details as { errors?: unknown }).errors;
        if (typeof errors === 'object' && errors !== null) {
            return errors as Record<string, string>;
        }
    }
    return {};
}

export function MovementForm({ onCreated }: MovementFormProps) {
    const { useCases, simulation } = useMovementsDependencies();
    const accounts = useAccountsOptions();

    const [accountId, setAccountId] = useState('acc-101');
    const [type, setType] = useState<MovementType>('DEBIT');
    const [amount, setAmount] = useState('120');
    const [description, setDescription] = useState('');

    const [isSubmitting, setIsSubmitting] = useState(false);
    const [submitError, setSubmitError] = useState<HttpError | null>(null);
    const [successMessage, setSuccessMessage] = useState<string | null>(null);

    const fieldErrors = extractFieldErrors(submitError?.details);

    const handleFieldChange = (setter: (value: string) => void) => (value: string) => {
        setSubmitError(null);
        setSuccessMessage(null);
        setter(value);
    };

    const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        setSubmitError(null);
        setSuccessMessage(null);
        setIsSubmitting(true);

        try {
            const created = await useCases.registerMovement.execute({
                accountId,
                type,
                amount: Number(amount),
                description,
            });
            setDescription('');
            setAmount('120');
            setSuccessMessage(`Movimiento ${created.id} registrado correctamente.`);
            simulation.notifyRefresh();
            onCreated(created);
        } catch (err) {
            if (isHttpError(err)) {
                setSubmitError(err);
            }
        } finally {
            setIsSubmitting(false);
        }
    };

    return (
        <section className="card">
            <h2>Registrar movimiento</h2>
            <p className="subtitle">
                Ejecuta <code>POST /movements</code> vía caso de uso y repositorio HTTP con refresco de cuentas y
                movimientos.
            </p>

            <form className="form-grid" onSubmit={(e) => void handleSubmit(e)} noValidate>
                <label className="field">
                    <span>Cuenta origen / destino</span>
                    <select value={accountId} onChange={(e) => handleFieldChange(setAccountId)(e.target.value)}>
                        {accounts.map((acc) => (
                            <option key={acc.id} value={acc.id}>
                                {acc.alias} ({formatMoney(acc.availableBalance, acc.currency)})
                                {acc.status === 'BLOCKED' ? ' [Bloqueada]' : ''}
                            </option>
                        ))}
                        {accounts.length === 0 && <option value="acc-101">Cuenta Sueldo Soles (acc-101)</option>}
                    </select>
                    {fieldErrors['accountId'] && <span className="field-error">{fieldErrors['accountId']}</span>}
                </label>

                <div className="form-row">
                    <label className="field">
                        <span>Tipo</span>
                        <select
                            value={type}
                            onChange={(e) => handleFieldChange((v) => setType(v as MovementType))(e.target.value)}
                        >
                            <option value="DEBIT">Débito (Cargo)</option>
                            <option value="CREDIT">Crédito (Abono)</option>
                        </select>
                        {fieldErrors['type'] && <span className="field-error">{fieldErrors['type']}</span>}
                    </label>

                    <label className="field">
                        <span>Monto *</span>
                        <input
                            type="number"
                            step="0.01"
                            value={amount}
                            onChange={(e) => handleFieldChange(setAmount)(e.target.value)}
                            placeholder="120.00"
                        />
                        {fieldErrors['amount'] && <span className="field-error">{fieldErrors['amount']}</span>}
                    </label>
                </div>

                <label className="field">
                    <span>Descripción * (mín. 3 caracteres)</span>
                    <input
                        type="text"
                        value={description}
                        onChange={(e) => handleFieldChange(setDescription)(e.target.value)}
                        placeholder="Ej. Pago de servicios, transferencia..."
                    />
                    {fieldErrors['description'] && <span className="field-error">{fieldErrors['description']}</span>}
                </label>

                <button type="submit" className="btn btn-primary" disabled={isSubmitting}>
                    {isSubmitting ? 'Registrando...' : 'Registrar movimiento'}
                </button>

                {submitError && (
                    <div className="error-banner" role="alert">
                        <div>
                            <strong>{submitError.code}</strong> ({submitError.status ?? 'RED'}) — {submitError.message}
                            {submitError.correlationId && (
                                <div className="meta-ref">Correlation ID: {submitError.correlationId}</div>
                            )}
                        </div>
                    </div>
                )}

                {successMessage && (
                    <div className="notice-banner" role="status">
                        {successMessage}
                    </div>
                )}
            </form>
        </section>
    );
}
