import { useCallback, useSyncExternalStore } from 'react';

import { usePlatformClient } from './context';

const getServerSnapshot = (): boolean => false;

/**
 * Subscribes to the global HTTP loading state via `useSyncExternalStore`
 * (`true` while at least one tracked request is in flight). Only re-renders
 * when the boolean loading state actually flips.
 */
export function useHttpLoading(): boolean {
    const client = usePlatformClient();
    const loading = client.http.loading;

    const subscribe = useCallback((onStoreChange: () => void) => loading.subscribe(onStoreChange), [loading]);
    const getSnapshot = useCallback(() => loading.getSnapshot().isLoading, [loading]);

    return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
