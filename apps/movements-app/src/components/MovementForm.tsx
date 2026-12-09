import { useMutation, useResource } from '@bank/http-react';
import { useState, type FormEvent } from 'react';

import {
    formatMoney,
    type Account,
    type CreateMovementDto,
    type Movement,
    type MovementType,
} from '../models/movement';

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
    const accounts = useResource<Account[]>('/accounts');

    const [accountId, setAccountId] = useState('acc-101');
    const [type, setType] = useState<MovementType>('DEBIT');
    const [amount, setAmount] = useState('120');
    const [description, setDescription] = useState('');
    const [successMessage, setSuccessMessage] = useState<string | null>(null);

    const createMovement = useMutation<CreateMovementDto, Movement>({
        request: (payload) => ({
            url: '/movements',
            method: 'POST',
            body: payload,
        }),
        invalidates: ['/movements', '/accounts'],
        onSuccess: (created) => {
            setDescription('');
            setAmount('120');
            setSuccessMessage(`Movimiento ${created.id} registrado correctamente.`);
            onCreated(created);
        },
    });

    const fieldErrors = extractFieldErrors(createMovement.error?.details);

    const handleFieldChange = (setter: (value: string) => void) => (value: string) => {
        if (createMovement.isError) {
            createMovement.reset();
        }
        setSuccessMessage(null);
        setter(value);
    };

    const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        setSuccessMessage(null);
        createMovement.mutate({
            accountId,
            type,
            amount: Number(amount),
            description,
        });
    };

    return (
        <section className="card">
            <h2>Registrar movimiento</h2>
            <p className="subtitle">
                Ejecuta <code>POST /movements</code> con invalidación automática de <code>/movements</code> y{' '}
                <code>/accounts</code>.
            </p>

            <form className="form-grid" onSubmit={handleSubmit} noValidate>
                <label className="field">
                    <span>Cuenta origen / destino</span>
                    <select value={accountId} onChange={(e) => handleFieldChange(setAccountId)(e.target.value)}>
                        {(accounts.data ?? []).map((acc) => (
                            <option key={acc.id} value={acc.id}>
                                {acc.alias} ({formatMoney(acc.availableBalance, acc.currency)})
                                {acc.status === 'BLOCKED' ? ' [Bloqueada]' : ''}
                            </option>
                        ))}
                        {!accounts.data && <option value="acc-101">Cuenta Sueldo Soles (acc-101)</option>}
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

                <button type="submit" className="btn btn-primary" disabled={createMovement.isPending}>
                    {createMovement.isPending ? 'Registrando...' : 'Registrar movimiento'}
                </button>

                {createMovement.error && (
                    <div className="error-banner" role="alert">
                        <div>
                            <strong>{createMovement.error.code}</strong> ({createMovement.error.status ?? 'RED'}) —{' '}
                            {createMovement.error.message}
                            {createMovement.error.correlationId && (
                                <div className="meta-ref">Correlation ID: {createMovement.error.correlationId}</div>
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
