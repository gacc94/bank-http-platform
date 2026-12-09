import { randomUUID } from 'node:crypto';

import type { NextFunction, Request, Response } from 'express';

const MAX_DELAY_MS = 15_000;

const SIMULATED_ERROR_MESSAGES: Record<number, { title: string; detail: string }> = {
    400: { title: 'Bad Request', detail: 'Simulated validation failure on mock API.' },
    401: { title: 'Unauthorized', detail: 'Simulated expired session or invalid token.' },
    403: { title: 'Forbidden', detail: 'Simulated insufficient banking permissions.' },
    404: { title: 'Not Found', detail: 'Simulated missing resource.' },
    422: { title: 'Unprocessable Entity', detail: 'Simulated business rule rejection.' },
    429: { title: 'Too Many Requests', detail: 'Simulated rate limit exceeded.' },
    500: { title: 'Internal Server Error', detail: 'Simulated unexpected core banking failure.' },
    503: { title: 'Service Unavailable', detail: 'Simulated temporary gateway unavailability.' },
};

export interface ProblemDetails {
    readonly type: string;
    readonly title: string;
    readonly status: number;
    readonly detail: string;
    readonly correlationId: string;
    readonly errors?: Record<string, string>;
}

export function getCorrelationId(req: Request, res: Response): string {
    const existing = res.getHeader('X-Correlation-Id');
    if (typeof existing === 'string' && existing.length > 0) {
        return existing;
    }
    const fromRequest = req.header('x-correlation-id');
    return fromRequest && fromRequest.trim().length > 0 ? fromRequest.trim() : randomUUID();
}

export function sendProblem(
    req: Request,
    res: Response,
    status: number,
    title: string,
    detail: string,
    errors?: Record<string, string>,
): void {
    const body: ProblemDetails = {
        type: `https://api.bank.local/problems/${status}`,
        title,
        status,
        detail,
        correlationId: getCorrelationId(req, res),
        ...(errors ? { errors } : {}),
    };
    res.status(status).json(body);
}

/**
 * Echoes `X-Correlation-Id` and supports `?delay=<ms>` and `?fail=<status>`
 * query toggles so consumer apps can demonstrate loading states, timeouts,
 * retries, and normalized `HttpError` banners live.
 */
export async function simulationMiddleware(req: Request, res: Response, next: NextFunction): Promise<void> {
    const correlationId = getCorrelationId(req, res);
    res.setHeader('X-Correlation-Id', correlationId);

    const rawDelay = typeof req.query['delay'] === 'string' ? Number(req.query['delay']) : 0;
    if (Number.isFinite(rawDelay) && rawDelay > 0) {
        const clamped = Math.min(Math.round(rawDelay), MAX_DELAY_MS);
        await new Promise<void>((resolve) => setTimeout(resolve, clamped));
        if (res.writableEnded) {
            return;
        }
    }

    const rawFail = typeof req.query['fail'] === 'string' ? Number(req.query['fail']) : 0;
    if (Number.isInteger(rawFail) && rawFail >= 400 && rawFail <= 599) {
        const preset = SIMULATED_ERROR_MESSAGES[rawFail] ?? {
            title: `HTTP ${rawFail}`,
            detail: `Simulated HTTP ${rawFail} error from mock API.`,
        };
        sendProblem(req, res, rawFail, preset.title, preset.detail);
        return;
    }

    next();
}
