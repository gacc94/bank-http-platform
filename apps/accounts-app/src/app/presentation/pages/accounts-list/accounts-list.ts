import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { isHttpError, type HttpError } from '@bank-http/angular';

import { ListAccountsUseCase } from '../../../application/use-cases/list-accounts.use-case';
import { formatMoney, type Account, type AccountStatus, type Currency } from '../../../domain/models/account.model';
import { SimulationControls } from '../../state/simulation-controls';

@Component({
    selector: 'app-accounts-list',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [RouterLink],
    template: `
        <section class="page-header">
            <div>
                <h1>Cuentas Bancarias</h1>
                <p class="subtitle">
                    Arquitectura hexagonal con <code>injectApiClient()</code> en repositorio HTTP, casos de uso y
                    Signals vía <code>&#64;bank/http-angular</code>.
                </p>
            </div>
            <div class="filters">
                <label class="filter-field">
                    <span>Estado</span>
                    <select [value]="statusFilter()" (change)="onStatusChange($event)">
                        <option value="">Todas</option>
                        <option value="ACTIVE">Activas</option>
                        <option value="BLOCKED">Bloqueadas</option>
                    </select>
                </label>
                <label class="filter-field">
                    <span>Moneda</span>
                    <select [value]="currencyFilter()" (change)="onCurrencyChange($event)">
                        <option value="">Todas</option>
                        <option value="PEN">Soles (PEN)</option>
                        <option value="USD">Dólares (USD)</option>
                    </select>
                </label>
                <button type="button" class="btn" [disabled]="isFetching()" (click)="reload()">
                    {{ isFetching() ? 'Actualizando...' : 'Recargar' }}
                </button>
            </div>
        </section>

        @if (isLoading()) {
            <div class="grid" aria-busy="true">
                @for (item of [1, 2, 3, 4]; track item) {
                    <div class="card skeleton-card"></div>
                }
            </div>
        } @else if (error(); as err) {
            <div class="error-banner" role="alert">
                <div>
                    <strong>{{ err.code }}</strong> — {{ err.message }}
                    @if (err.correlationId) {
                        <div class="meta-ref">Correlation ID: {{ err.correlationId }}</div>
                    }
                </div>
                <button type="button" class="btn btn-primary" (click)="reload()">Reintentar</button>
            </div>
        } @else if (accounts(); as list) {
            @if (list.length === 0) {
                <div class="card empty-state">No se encontraron cuentas con los filtros seleccionados.</div>
            } @else {
                <div class="grid">
                    @for (account of list; track account.id) {
                        <a class="card account-card" [routerLink]="['/accounts', account.id]">
                            <div class="account-top">
                                <span class="account-alias">{{ account.alias }}</span>
                                <span
                                    class="badge"
                                    [class.badge-active]="account.status === 'ACTIVE'"
                                    [class.badge-blocked]="account.status === 'BLOCKED'"
                                >
                                    {{ account.status === 'ACTIVE' ? 'Activa' : 'Bloqueada' }}
                                </span>
                            </div>
                            <p class="account-number">{{ account.number }}</p>
                            <div class="account-balance">
                                <span class="balance-label">Saldo contable</span>
                                <strong class="balance-value">{{
                                    formatMoney(account.balance, account.currency)
                                }}</strong>
                            </div>
                            <span class="detail-cta">Ver detalle &rarr;</span>
                        </a>
                    }
                </div>
            }
        }
    `,
    styles: `
        .page-header {
            display: flex;
            flex-wrap: wrap;
            justify-content: space-between;
            align-items: flex-end;
            gap: 1rem;
            margin-bottom: 1.5rem;
        }
        h1 {
            margin: 0;
            font-size: 1.5rem;
        }
        .subtitle {
            margin: 0.25rem 0 0;
            color: var(--muted);
            font-size: 0.92rem;
        }
        .filters {
            display: flex;
            flex-wrap: wrap;
            align-items: flex-end;
            gap: 0.75rem;
        }
        .filter-field {
            display: flex;
            flex-direction: column;
            gap: 0.25rem;
            font-size: 0.8rem;
            color: var(--muted);
        }
        .filter-field select {
            padding: 0.48rem 0.65rem;
            border: 1px solid var(--border);
            border-radius: 0.5rem;
            background: var(--surface);
            color: var(--text);
        }
        .grid {
            display: grid;
            grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
            gap: 1rem;
        }
        .account-card {
            display: flex;
            flex-direction: column;
            gap: 0.75rem;
            transition:
                transform 120ms ease,
                border-color 120ms ease;
        }
        .account-card:hover {
            transform: translateY(-2px);
            border-color: var(--primary);
        }
        .account-top {
            display: flex;
            justify-content: space-between;
            align-items: flex-start;
            gap: 0.5rem;
        }
        .account-alias {
            font-weight: 600;
            font-size: 1.05rem;
        }
        .account-number {
            margin: 0;
            color: var(--muted);
            font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
            font-size: 0.85rem;
        }
        .account-balance {
            display: flex;
            flex-direction: column;
            padding-top: 0.5rem;
            border-top: 1px solid var(--border);
        }
        .balance-label {
            font-size: 0.78rem;
            color: var(--muted);
        }
        .balance-value {
            font-size: 1.35rem;
            color: var(--primary);
        }
        .detail-cta {
            font-size: 0.85rem;
            font-weight: 600;
            color: var(--accent);
        }
        .skeleton-card {
            height: 170px;
            background: linear-gradient(90deg, #eceff6 25%, #f6f8fc 50%, #eceff6 75%);
            background-size: 200% 100%;
            animation: shimmer 1.2s infinite;
        }
        .empty-state {
            text-align: center;
            color: var(--muted);
            padding: 2rem;
        }
        @keyframes shimmer {
            0% {
                background-position: 200% 0;
            }
            100% {
                background-position: -200% 0;
            }
        }
    `,
})
export class AccountsListPage {
    private readonly listAccounts = inject(ListAccountsUseCase);
    private readonly simulation = inject(SimulationControls);

    protected readonly formatMoney = formatMoney;
    protected readonly statusFilter = signal<'' | AccountStatus>('');
    protected readonly currencyFilter = signal<'' | Currency>('');
    private readonly reloadTrigger = signal(0);

    protected readonly accounts = signal<Account[] | null>(null);
    protected readonly error = signal<HttpError | null>(null);
    protected readonly isFetching = signal(false);
    protected readonly isLoading = computed(() => this.isFetching() && this.accounts() === null);

    constructor() {
        effect((onCleanup) => {
            const status = this.statusFilter() || undefined;
            const currency = this.currencyFilter() || undefined;
            // Track explicit reload and global reset notifications
            this.reloadTrigger();
            this.simulation.refreshTick();

            const controller = new AbortController();
            onCleanup(() => controller.abort());

            untracked(() => {
                void this.loadAccounts({ status, currency }, controller.signal);
            });
        });
    }

    protected reload(): void {
        this.reloadTrigger.update((count) => count + 1);
    }

    protected onStatusChange(event: Event): void {
        this.statusFilter.set((event.target as HTMLSelectElement).value as '' | AccountStatus);
    }

    protected onCurrencyChange(event: Event): void {
        this.currencyFilter.set((event.target as HTMLSelectElement).value as '' | Currency);
    }

    private async loadAccounts(
        filter: { status?: AccountStatus; currency?: Currency },
        abortSignal: AbortSignal,
    ): Promise<void> {
        this.isFetching.set(true);
        this.error.set(null);

        try {
            const result = await this.listAccounts.execute(filter, abortSignal);
            if (!abortSignal.aborted) {
                this.accounts.set(result);
            }
        } catch (err) {
            if (abortSignal.aborted || (isHttpError(err) && err.code === 'ABORTED_ERROR')) {
                return;
            }
            if (isHttpError(err)) {
                this.error.set(err);
            }
        } finally {
            if (!abortSignal.aborted) {
                this.isFetching.set(false);
            }
        }
    }
}
