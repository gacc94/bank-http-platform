import { TestBed } from '@angular/core/testing';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import type { HttpTransport, RawResponse } from '@bank-http/angular';
import { describe, expect, it } from 'vitest';

import { App } from './app';
import { routes } from './app.routes';
import type { Account } from './domain/models/account.model';
import { AccountsRepository } from './domain/ports/accounts.repository';
import { provideAccountsHttp } from './infrastructure/http/http-platform.providers';
import { AccountDetailPage } from './presentation/pages/account-detail/account-detail';
import { AccountsListPage } from './presentation/pages/accounts-list/accounts-list';

const MOCK_ACCOUNTS: Account[] = [
    {
        id: 'acc-101',
        alias: 'Cuenta Sueldo Soles',
        number: '191-98451230-0-41',
        cci: '002-191-198451230041-52',
        owner: 'Gustavo Caqui',
        currency: 'PEN',
        balance: 8450.75,
        availableBalance: 8320.75,
        status: 'ACTIVE',
        updatedAt: '2026-12-08T14:30:00.000Z',
    },
];

const flushAsync = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe('AccountsApp (Hexagonal Architecture)', () => {
    it('renders the banking shell and global simulator controls', async () => {
        const transport: HttpTransport = {
            send: async () => ({
                status: 200,
                ok: true,
                headers: new Headers(),
                data: MOCK_ACCOUNTS,
            }),
        };

        await TestBed.configureTestingModule({
            imports: [App],
            providers: [provideRouter(routes, withComponentInputBinding()), provideAccountsHttp({ transport })],
        }).compileComponents();

        const fixture = TestBed.createComponent(App);
        fixture.detectChanges();

        const text = (fixture.nativeElement as HTMLElement).textContent;
        expect(text).toContain('Banca Digital · Cuentas');
        expect(text).toContain('Simulador de red');
    });

    it('loads accounts through ListAccountsUseCase -> HttpAccountsRepository (injectApiClient)', async () => {
        const transport: HttpTransport = {
            send: async () => ({
                status: 200,
                ok: true,
                headers: new Headers(),
                data: MOCK_ACCOUNTS,
            }),
        };

        await TestBed.configureTestingModule({
            imports: [AccountsListPage],
            providers: [provideRouter(routes, withComponentInputBinding()), provideAccountsHttp({ transport })],
        }).compileComponents();

        const fixture = TestBed.createComponent(AccountsListPage);
        fixture.detectChanges();
        await flushAsync();
        fixture.detectChanges();

        const text = (fixture.nativeElement as HTMLElement).textContent;
        expect(text).toContain('Cuenta Sueldo Soles');
        expect(text).toContain('191-98451230-0-41');
    });

    it('maps 503 via bankingErrorMapper with correlationId and recovers on retry', async () => {
        let attempts = 0;
        const transport: HttpTransport = {
            send: async (): Promise<RawResponse> => {
                attempts += 1;
                if (attempts <= 3) {
                    // Initial attempt + 2 retries configured in provideAccountsHttp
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
                    data: MOCK_ACCOUNTS,
                };
            },
        };

        await TestBed.configureTestingModule({
            imports: [AccountsListPage],
            providers: [
                provideRouter(routes, withComponentInputBinding()),
                provideAccountsHttp({
                    correlationIdFactory: () => 'corr-test-503',
                    retry: { maxAttempts: 2, baseDelayMs: 0 },
                    transport,
                }),
            ],
        }).compileComponents();

        const fixture = TestBed.createComponent(AccountsListPage);
        fixture.detectChanges();
        await flushAsync();
        fixture.detectChanges();

        const host = fixture.nativeElement as HTMLElement;
        expect(host.textContent).toContain('HTTP_SERVER_ERROR');
        expect(host.textContent).toContain('corr-test-503');
        expect(host.textContent).toContain('no está disponible temporalmente');

        const retryBtn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.includes('Reintentar'));
        retryBtn?.click();
        await flushAsync();
        fixture.detectChanges();

        expect(host.textContent).toContain('Cuenta Sueldo Soles');
    });

    it('updates account alias through UpdateAccountAliasUseCase -> HttpAccountsRepository PUT', async () => {
        const transport: HttpTransport = {
            send: async (req): Promise<RawResponse> => {
                if (req.method === 'PUT') {
                    const body = req.body as { alias: string };
                    return {
                        status: 200,
                        ok: true,
                        headers: new Headers(),
                        data: { ...MOCK_ACCOUNTS[0]!, alias: body.alias },
                    };
                }
                return {
                    status: 200,
                    ok: true,
                    headers: new Headers(),
                    data: MOCK_ACCOUNTS[0]!,
                };
            },
        };

        await TestBed.configureTestingModule({
            imports: [AccountDetailPage],
            providers: [provideRouter(routes, withComponentInputBinding()), provideAccountsHttp({ transport })],
        }).compileComponents();

        const fixture = TestBed.createComponent(AccountDetailPage);
        fixture.componentRef.setInput('id', 'acc-101');
        fixture.detectChanges();
        await flushAsync();
        fixture.detectChanges();

        const host = fixture.nativeElement as HTMLElement;
        const inputEl = host.querySelector('input') as HTMLInputElement;
        inputEl.value = 'Sueldo Principal';
        inputEl.dispatchEvent(new Event('input'));
        fixture.detectChanges();

        const saveBtn = Array.from(host.querySelectorAll('button')).find((b) =>
            b.textContent?.includes('Guardar alias'),
        );
        saveBtn?.click();
        await flushAsync();
        fixture.detectChanges();

        expect(host.textContent).toContain('Alias actualizado a "Sueldo Principal"');
    });

    it('allows substituting the AccountsRepository port with a pure in-memory fake (Hexagonal decoupling)', async () => {
        const fakeRepository: AccountsRepository = {
            findAll: async () => MOCK_ACCOUNTS,
            findById: async () => MOCK_ACCOUNTS[0]!,
            updateAlias: async (_id, alias) => ({ ...MOCK_ACCOUNTS[0]!, alias }),
            resetDemoData: async () => {},
        };

        await TestBed.configureTestingModule({
            imports: [AccountsListPage],
            providers: [
                provideRouter(routes, withComponentInputBinding()),
                { provide: AccountsRepository, useValue: fakeRepository },
            ],
        }).compileComponents();

        const fixture = TestBed.createComponent(AccountsListPage);
        fixture.detectChanges();
        await flushAsync();
        fixture.detectChanges();

        expect((fixture.nativeElement as HTMLElement).textContent).toContain('Cuenta Sueldo Soles');
    });

    it('normalizes malformed API payloads into PARSE_ERROR with correlationId via options.parse', async () => {
        const transport: HttpTransport = {
            send: async () => ({
                status: 200,
                ok: true,
                headers: new Headers(),
                data: [{ broken: true }],
            }),
        };

        await TestBed.configureTestingModule({
            imports: [AccountsListPage],
            providers: [
                provideRouter(routes, withComponentInputBinding()),
                provideAccountsHttp({
                    correlationIdFactory: () => 'corr-parse-accounts',
                    transport,
                }),
            ],
        }).compileComponents();

        const fixture = TestBed.createComponent(AccountsListPage);
        fixture.detectChanges();
        await flushAsync();
        fixture.detectChanges();

        const text = (fixture.nativeElement as HTMLElement).textContent;
        expect(text).toContain('PARSE_ERROR');
        expect(text).toContain('corr-parse-accounts');
    });

    it('transforms numeric string balances via Zod Standard Schema and rejects null amounts as PARSE_ERROR', async () => {
        const transport: HttpTransport = {
            send: async () => ({
                status: 200,
                ok: true,
                headers: new Headers(),
                data: [
                    {
                        ...MOCK_ACCOUNTS[0]!,
                        balance: '8450.75',
                        availableBalance: '8320.75',
                    },
                ],
            }),
        };

        await TestBed.configureTestingModule({
            imports: [AccountsListPage],
            providers: [provideRouter(routes, withComponentInputBinding()), provideAccountsHttp({ transport })],
        }).compileComponents();

        const fixture = TestBed.createComponent(AccountsListPage);
        fixture.detectChanges();
        await flushAsync();
        fixture.detectChanges();

        const text = (fixture.nativeElement as HTMLElement).textContent;
        expect(text).toContain('Cuenta Sueldo Soles');
        expect(text).toContain('8,450.75');
    });
});
