import type { HttpInterceptor, HttpResponse, NextFn, NormalizedRequest } from './types';

/**
 * Manages middleware interceptors registered on an `ApiClient` instance.
 * Returning an unsubscribe function from `use()` makes dynamic lifecycle
 * registration (e.g. attaching a temporary tracing or auth hook) leak-free.
 */
export class InterceptorManager {
    private readonly items: HttpInterceptor[];

    constructor(initial: readonly HttpInterceptor[] = []) {
        this.items = [...initial];
    }

    use(interceptor: HttpInterceptor): () => void {
        this.items.push(interceptor);
        let active = true;

        return () => {
            if (!active) {
                return;
            }
            active = false;

            const index = this.items.indexOf(interceptor);
            if (index >= 0) {
                this.items.splice(index, 1);
            }
        };
    }

    snapshot(): readonly HttpInterceptor[] {
        return [...this.items];
    }
}

/**
 * Executes middleware interceptors in registration order around the terminal
 * HTTP transport call (Chain of Responsibility / Onion pipeline).
 */
export function runInterceptorPipeline(
    interceptors: readonly HttpInterceptor[],
    request: NormalizedRequest,
    terminal: NextFn,
): Promise<HttpResponse<unknown>> {
    const dispatch = (index: number, currentRequest: NormalizedRequest): Promise<HttpResponse<unknown>> => {
        const interceptor = interceptors[index];
        if (!interceptor) {
            return terminal(currentRequest);
        }

        return interceptor(currentRequest, (nextRequest) => dispatch(index + 1, nextRequest));
    };

    return dispatch(0, request);
}
