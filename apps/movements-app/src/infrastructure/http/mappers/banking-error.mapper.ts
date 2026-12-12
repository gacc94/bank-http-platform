import type { HttpError, HttpErrorMapper } from '@bank-http/react';

/**
 * Translates technical HTTP status errors into domain-friendly Spanish banking
 * messages while preserving `code`, `status`, `details`, and `correlationId`.
 */
export const bankingErrorMapper: HttpErrorMapper = (error: HttpError): HttpError => {
    if (error.status === 503) {
        return error.with({
            message: 'El servicio de movimientos no está disponible temporalmente. Intenta nuevamente.',
        });
    }
    if (error.status === 401) {
        return error.with({
            message: 'Tu sesión bancaria expiró. Vuelve a iniciar sesión para continuar.',
        });
    }
    return error;
};
