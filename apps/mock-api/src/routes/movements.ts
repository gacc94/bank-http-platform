import { Router } from 'express';

import type { BankingStore, MovementType } from '../data/store';
import { sendProblem } from '../middleware/simulation';

const VALID_TYPES = new Set<MovementType>(['DEBIT', 'CREDIT']);

export function createMovementsRouter(store: BankingStore): Router {
    const router = Router();

    router.get('/', (req, res) => {
        const accountId =
            typeof req.query['accountId'] === 'string' && req.query['accountId'].trim().length > 0
                ? req.query['accountId'].trim()
                : undefined;
        const typeParam = typeof req.query['type'] === 'string' ? req.query['type'].toUpperCase() : undefined;
        const type = typeParam && VALID_TYPES.has(typeParam as MovementType) ? (typeParam as MovementType) : undefined;

        res.json(store.listMovements({ accountId, type }));
    });

    router.get('/:id', (req, res) => {
        const movement = store.getMovement(req.params.id);
        if (!movement) {
            sendProblem(req, res, 404, 'Movement Not Found', `Movement "${req.params.id}" does not exist.`);
            return;
        }
        res.json(movement);
    });

    router.post('/', (req, res) => {
        const body = (req.body ?? {}) as Record<string, unknown>;
        const errors: Record<string, string> = {};

        const accountId = typeof body['accountId'] === 'string' ? body['accountId'].trim() : '';
        if (accountId.length === 0) {
            errors['accountId'] = 'Account ID is required.';
        }

        const type = typeof body['type'] === 'string' ? body['type'].toUpperCase() : '';
        if (!VALID_TYPES.has(type as MovementType)) {
            errors['type'] = 'Type must be DEBIT or CREDIT.';
        }

        const amount = typeof body['amount'] === 'number' ? body['amount'] : Number.NaN;
        if (!Number.isFinite(amount) || amount <= 0) {
            errors['amount'] = 'Amount must be a positive number greater than 0.';
        }

        const description = typeof body['description'] === 'string' ? body['description'].trim() : '';
        if (description.length < 3) {
            errors['description'] = 'Description must contain at least 3 characters.';
        }

        if (Object.keys(errors).length > 0) {
            sendProblem(req, res, 400, 'Validation Failed', 'Please review the movement fields and try again.', errors);
            return;
        }

        const account = store.getAccount(accountId);
        if (!account) {
            sendProblem(req, res, 404, 'Account Not Found', `Account "${accountId}" does not exist.`);
            return;
        }

        if (account.status !== 'ACTIVE') {
            sendProblem(
                req,
                res,
                422,
                'Account Blocked',
                `Account "${account.alias}" is blocked and cannot accept movements.`,
            );
            return;
        }

        if (type === 'DEBIT' && amount > account.availableBalance) {
            sendProblem(
                req,
                res,
                422,
                'Insufficient Funds',
                `Insufficient available balance (${account.availableBalance} ${account.currency}).`,
            );
            return;
        }

        const created = store.createMovement({
            accountId,
            type: type as MovementType,
            amount,
            description,
        });

        res.status(201).json(created);
    });

    router.delete('/:id', (req, res) => {
        const deleted = store.deleteMovement(req.params.id);
        if (!deleted) {
            sendProblem(req, res, 404, 'Movement Not Found', `Movement "${req.params.id}" does not exist.`);
            return;
        }
        res.status(204).end();
    });

    return router;
}
