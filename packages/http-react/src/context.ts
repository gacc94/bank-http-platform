import { createPlatformClient, type ApiClient, type HttpClientConfig, type PlatformClient } from '@bank-http/core';
import {
    createContext,
    createElement,
    useContext,
    useEffect,
    useState,
    type ReactElement,
    type ReactNode,
} from 'react';

const HttpPlatformContext = createContext<PlatformClient | null>(null);

const MISSING_PROVIDER_MESSAGE =
    'No PlatformClient found in React context. Wrap your component tree with <HttpPlatformProvider>.';

export type HttpPlatformProviderProps =
    | {
          /** Pre-constructed `PlatformClient` managed by the caller (not cleared on unmount). */
          readonly client: PlatformClient;
          readonly config?: never;
          readonly children?: ReactNode;
      }
    | {
          readonly client?: never;
          /** Declarative configuration used to create an isolated `PlatformClient` owned by this provider. */
          readonly config?: HttpClientConfig;
          readonly children?: ReactNode;
      };

/**
 * Provides an isolated `PlatformClient` to a React component subtree via Context
 * (never backed by a module-level singleton so independent microfrontends and
 * SSR requests stay isolated).
 *
 * When created from `config`, automatically aborts in-flight requests and purges
 * cached resources on unmount. When given a pre-constructed `client`, lifecycle
 * ownership stays with the caller.
 */
export function HttpPlatformProvider(props: HttpPlatformProviderProps): ReactElement {
    const [ownedClient] = useState<PlatformClient | null>(() =>
        props.client ? null : createPlatformClient(props.config),
    );
    const activeClient = props.client ?? ownedClient;

    useEffect(() => {
        if (!ownedClient) {
            return undefined;
        }
        return () => {
            ownedClient.clear();
        };
    }, [ownedClient]);

    return createElement(HttpPlatformContext.Provider, { value: activeClient }, props.children);
}

/**
 * Resolves the active `PlatformClient` from React Context, useful for logout
 * hygiene (`client.clear()`) or manual cache invalidation (`client.invalidate()`).
 */
export function usePlatformClient(): PlatformClient {
    const client = useContext(HttpPlatformContext);
    if (!client) {
        throw new Error(MISSING_PROVIDER_MESSAGE);
    }
    return client;
}

/**
 * Resolves the underlying framework-agnostic `ApiClient` from React Context.
 * Allows teams using Zustand, Redux, external state libraries, or plain React state to adopt
 * standardized banking transport, interceptors, `HttpError` normalization, and
 * global loading tracking without using the optional cache layer.
 */
export function useApiClient(): ApiClient {
    return usePlatformClient().http;
}
