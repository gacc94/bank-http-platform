import { createContext, useContext, type ReactNode } from 'react';

import type { MovementsUseCases } from '../../application/use-cases';
import type { SimulationStore } from '../state/simulation.store';

interface MovementsDependencies {
    readonly useCases: MovementsUseCases;
    readonly simulation: SimulationStore;
}

const MovementsDependenciesContext = createContext<MovementsDependencies | null>(null);

export interface MovementsDependenciesProviderProps {
    readonly useCases: MovementsUseCases;
    readonly simulation: SimulationStore;
    readonly children: ReactNode;
}

export function MovementsDependenciesProvider({ useCases, simulation, children }: MovementsDependenciesProviderProps) {
    return (
        <MovementsDependenciesContext.Provider value={{ useCases, simulation }}>
            {children}
        </MovementsDependenciesContext.Provider>
    );
}

export function useMovementsDependencies(): MovementsDependencies {
    const deps = useContext(MovementsDependenciesContext);
    if (!deps) {
        throw new Error('useMovementsDependencies must be used inside MovementsDependenciesProvider.');
    }
    return deps;
}
