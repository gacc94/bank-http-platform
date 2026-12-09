import { TestBed } from '@angular/core/testing';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { provideHttpPlatform, type HttpTransport, type RawResponse } from '@bank/http-angular';
import { describe, expect, it } from 'vitest';

import { App } from './app';
import { routes } from './app.routes';
import type { Account } from './models/account';
import { AccountsListPage } from './pages/accounts-list/accounts-list';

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

describe('AccountsApp', () => {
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
            providers: [
                provideRouter(routes, withComponentInputBinding()),
                provideHttpPlatform({ baseUrl: 'http://localhost:3001/api', transport }),
            ],
        }).compileComponents();

        const fixture = TestBed.createComponent(App);
        fixture.detectChanges();

        const text = (fixture.nativeElement as HTMLElement).textContent;
        expect(text).toContain('Banca Digital · Cuentas');
        expect(text).toContain('Simulador de red');
    });

    it('loads and displays accounts through injectResource()', async () => {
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
            providers: [
                provideRouter(routes, withComponentInputBinding()),
                provideHttpPlatform({ baseUrl: 'http://localhost:3001/api', transport }),
            ],
        }).compileComponents();

        const fixture = TestBed.createComponent(AccountsListPage);
        fixture.detectChanges();
        await flushAsync();
        fixture.detectChanges();

        const text = (fixture.nativeElement as HTMLElement).textContent;
        expect(text).toContain('Cuenta Sueldo Soles');
        expect(text).toContain('191-98451230-0-41');
    });

    it('renders normalized HttpError banner with correlationId and recovers on retry', async () => {
        let attempts = 0;
        const transport: HttpTransport = {
            send: async (): Promise<RawResponse> => {
                attempts += 1;
                if (attempts === 1) {
                    return {
                        status: 503,
                        ok: false,
                        headers: new Headers(),
                        data: { message: 'Servicio no disponible' },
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
                provideHttpPlatform({
                    baseUrl: 'http://localhost:3001/api',
                    correlationIdFactory: () => 'corr-test-503',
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

        const retryBtn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.includes('Reintentar'));
        retryBtn?.click();
        await flushAsync();
        fixture.detectChanges();

        expect(host.textContent).toContain('Cuenta Sueldo Soles');
    });
});
