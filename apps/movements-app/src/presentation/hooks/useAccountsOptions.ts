import { useEffect, useState } from 'react';

import type { Account } from '../../domain/models/movement.model';
import { useMovementsDependencies } from '../context/MovementsDependenciesContext';

export function useAccountsOptions(): readonly Account[] {
    const { useCases, simulation } = useMovementsDependencies();
    const [accounts, setAccounts] = useState<Account[]>([]);

    useEffect(() => {
        let controller: AbortController | null = null;

        const run = async () => {
            controller?.abort();
            const current = new AbortController();
            controller = current;

            try {
                const list = await useCases.listAccounts.execute(current.signal);
                if (!current.signal.aborted) {
                    setAccounts(list);
                }
            } catch {
                // Keep previous/fallback account options if the lookup fails.
            }
        };

        void run();
        const unsubscribe = simulation.subscribeRefresh(() => {
            void run();
        });

        return () => {
            unsubscribe();
            controller?.abort();
        };
    }, [useCases, simulation]);

    return accounts;
}
