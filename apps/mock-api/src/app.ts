import cors from 'cors';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';

import { createBankingStore, type BankingStore } from './data/store';
import { sendProblem, simulationMiddleware } from './middleware/simulation';
import { createAccountsRouter } from './routes/accounts';
import { createMovementsRouter } from './routes/movements';

export function createApp(store: BankingStore = createBankingStore()): Express {
    const app = express();

    app.use(
        cors({
            origin: true,
            credentials: true,
            exposedHeaders: ['X-Correlation-Id'],
        }),
    );
    app.use(express.json());
    app.use(simulationMiddleware);

    app.get('/api/health', (_req, res) => {
        res.json({ status: 'ok', service: '@bank/mock-api' });
    });

    app.post('/api/reset', (_req, res) => {
        store.reset();
        res.json({ reset: true });
    });

    app.use('/api/accounts', createAccountsRouter(store));
    app.use('/api/movements', createMovementsRouter(store));

    app.use((req, res) => {
        sendProblem(req, res, 404, 'Route Not Found', `No route matches ${req.method} ${req.originalUrl}.`);
    });

    app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
        if (err instanceof SyntaxError && 'status' in err && (err as { status?: number }).status === 400) {
            sendProblem(req, res, 400, 'Malformed JSON', 'Request body contains invalid JSON.');
            return;
        }
        const detail = err instanceof Error ? err.message : 'Unexpected server error.';
        sendProblem(req, res, 500, 'Internal Server Error', detail);
    });

    return app;
}
