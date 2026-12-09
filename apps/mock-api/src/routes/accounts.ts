import { Router } from 'express';

import type { AccountStatus, BankingStore, Currency } from '../data/store';
import { sendProblem } from '../middleware/simulation';

const VALID_STATUSES = new Set<AccountStatus>(['ACTIVE', 'BLOCKED']);
const VALID_CURRENCIES = new Set<Currency>(['PEN', 'USD']);

export function createAccountsRouter(store: BankingStore): Router {
    const router = Router();

    router.get('/', (req, res) => {
        const statusParam = typeof req.query['status'] === 'string' ? req.query['status'].toUpperCase() : undefined;
        const currencyParam =
            typeof req.query['currency'] === 'string' ? req.query['currency'].toUpperCase() : undefined;

        const status =
            statusParam && VALID_STATUSES.has(statusParam as AccountStatus)
                ? (statusParam as AccountStatus)
                : undefined;
        const currency =
            currencyParam && VALID_CURRENCIES.has(currencyParam as Currency) ? (currencyParam as Currency) : undefined;

        res.json(store.listAccounts({ status, currency }));
    });

    router.get('/:id', (req, res) => {
        const account = store.getAccount(req.params.id);
        if (!account) {
            sendProblem(req, res, 404, 'Account Not Found', `Account "${req.params.id}" does not exist.`);
            return;
        }
        res.json(account);
    });

    router.put('/:id', (req, res) => {
        const body = (req.body ?? {}) as Record<string, unknown>;
        const errors: Record<string, string> = {};

        let alias: string | undefined;
        if ('alias' in body) {
            if (typeof body['alias'] !== 'string' || body['alias'].trim().length < 3) {
                errors['alias'] = 'Alias must be a string with at least 3 characters.';
            } else {
                alias = body['alias'].trim();
            }
        }

        let status: AccountStatus | undefined;
        if ('status' in body) {
            if (typeof body['status'] !== 'string' || !VALID_STATUSES.has(body['status'] as AccountStatus)) {
                errors['status'] = 'Status must be ACTIVE or BLOCKED.';
            } else {
                status = body['status'] as AccountStatus;
            }
        }

        if (Object.keys(errors).length > 0) {
            sendProblem(req, res, 400, 'Validation Failed', 'Invalid account update payload.', errors);
            return;
        }

        const updated = store.updateAccount(req.params.id, { alias, status });
        if (!updated) {
            sendProblem(req, res, 404, 'Account Not Found', `Account "${req.params.id}" does not exist.`);
            return;
        }

        res.json(updated);
    });

    return router;
}
