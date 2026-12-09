import { ChangeDetectionStrategy, Component, input, linkedSignal, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { injectMutation, injectResource } from '@bank/http-angular';

import { formatMoney, type Account } from '../../models/account';

@Component({
    selector: 'app-account-detail',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [RouterLink],
    template: `
        <div class="back-row">
            <a routerLink="/accounts" class="btn">&larr; Volver a cuentas</a>
            <button type="button" class="btn" [disabled]="account.isFetching()" (click)="account.reload()">
                {{ account.isFetching() ? 'Actualizando...' : 'Refrescar detalle' }}
            </button>
        </div>

        @if (account.isLoading()) {
            <div class="card loading-box" aria-busy="true">Cargando detalle de la cuenta...</div>
        } @else if (account.error(); as err) {
            <div class="error-banner" role="alert">
                <div>
                    <strong>{{ err.code }}</strong> ({{ err.status ?? 'RED' }}) — {{ err.message }}
                    @if (err.correlationId) {
                        <div class="meta-ref">Correlation ID: {{ err.correlationId }}</div>
                    }
                </div>
                <button type="button" class="btn btn-primary" (click)="account.reload()">Reintentar</button>
            </div>
        } @else if (account.data(); as data) {
            <article class="card detail-card">
                <header class="detail-header">
                    <div>
                        <h1>{{ data.alias }}</h1>
                        <p class="owner">Titular: {{ data.owner }}</p>
                    </div>
                    <span
                        class="badge"
                        [class.badge-active]="data.status === 'ACTIVE'"
                        [class.badge-blocked]="data.status === 'BLOCKED'"
                    >
                        {{ data.status === 'ACTIVE' ? 'Activa' : 'Bloqueada' }}
                    </span>
                </header>

                <dl class="detail-grid">
                    <div>
                        <dt>Número de cuenta</dt>
                        <dd class="mono">{{ data.number }}</dd>
                    </div>
                    <div>
                        <dt>CCI interbancario</dt>
                        <dd class="mono">{{ data.cci }}</dd>
                    </div>
                    <div>
                        <dt>Saldo contable</dt>
                        <dd class="amount">{{ formatMoney(data.balance, data.currency) }}</dd>
                    </div>
                    <div>
                        <dt>Saldo disponible</dt>
                        <dd class="amount available">{{ formatMoney(data.availableBalance, data.currency) }}</dd>
                    </div>
                </dl>

                <section class="alias-form">
                    <h2>Actualizar alias (PUT + invalidación automática)</h2>
                    <div class="alias-row">
                        <input
                            type="text"
                            [value]="aliasDraft()"
                            (input)="onAliasInput($event)"
                            placeholder="Nuevo alias de la cuenta"
                            aria-label="Alias de la cuenta"
                        />
                        <button
                            type="button"
                            class="btn btn-primary"
                            [disabled]="updateAlias.isPending()"
                            (click)="saveAlias()"
                        >
                            {{ updateAlias.isPending() ? 'Guardando...' : 'Guardar alias' }}
                        </button>
                    </div>

                    @if (updateAlias.error(); as err) {
                        <p class="inline-error" role="alert">
                            {{ err.message }}
                            @if (err.correlationId) {
                                <span class="meta-ref"> ({{ err.correlationId }})</span>
                            }
                        </p>
                    } @else if (savedMessage()) {
                        <p class="inline-success" role="status">{{ savedMessage() }}</p>
                    }
                </section>
            </article>
        }
    `,
    styles: `
        .back-row {
            display: flex;
            justify-content: space-between;
            align-items: center;
            gap: 0.75rem;
            margin-bottom: 1.25rem;
        }
        .loading-box {
            padding: 2rem;
            text-align: center;
            color: var(--muted);
        }
        .detail-card {
            display: flex;
            flex-direction: column;
            gap: 1.5rem;
        }
        .detail-header {
            display: flex;
            justify-content: space-between;
            align-items: flex-start;
            gap: 1rem;
        }
        h1 {
            margin: 0;
            font-size: 1.5rem;
        }
        .owner {
            margin: 0.25rem 0 0;
            color: var(--muted);
        }
        .detail-grid {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
            gap: 1rem;
            margin: 0;
            padding: 1rem 0;
            border-top: 1px solid var(--border);
            border-bottom: 1px solid var(--border);
        }
        dt {
            font-size: 0.8rem;
            color: var(--muted);
            margin-bottom: 0.2rem;
        }
        dd {
            margin: 0;
            font-weight: 600;
        }
        .mono {
            font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        }
        .amount {
            font-size: 1.25rem;
            color: var(--primary);
        }
        .available {
            color: var(--success-text);
        }
        .alias-form h2 {
            margin: 0 0 0.75rem;
            font-size: 1rem;
        }
        .alias-row {
            display: flex;
            flex-wrap: wrap;
            gap: 0.75rem;
        }
        .alias-row input {
            flex: 1 1 240px;
            padding: 0.55rem 0.75rem;
            border: 1px solid var(--border);
            border-radius: 0.5rem;
        }
        .inline-error {
            margin: 0.6rem 0 0;
            color: var(--danger-text);
            font-size: 0.9rem;
        }
        .inline-success {
            margin: 0.6rem 0 0;
            color: var(--success-text);
            font-size: 0.9rem;
            font-weight: 500;
        }
    `,
})
export class AccountDetailPage {
    protected readonly formatMoney = formatMoney;
    readonly id = input.required<string>();

    protected readonly account = injectResource<Account>(() => `/accounts/${this.id()}`);
    protected readonly aliasDraft = linkedSignal(() => this.account.data()?.alias ?? '');
    protected readonly savedMessage = signal<string | null>(null);

    protected readonly updateAlias = injectMutation<string, Account>(() => ({
        request: (alias) => ({
            url: `/accounts/${this.id()}`,
            method: 'PUT',
            body: { alias },
        }),
        invalidates: ['/accounts'],
        onSuccess: (updated) => {
            this.savedMessage.set(`Alias actualizado a "${updated.alias}".`);
        },
    }));

    protected onAliasInput(event: Event): void {
        this.savedMessage.set(null);
        this.aliasDraft.set((event.target as HTMLInputElement).value);
    }

    protected saveAlias(): void {
        this.savedMessage.set(null);
        this.updateAlias.mutate(this.aliasDraft());
    }
}
