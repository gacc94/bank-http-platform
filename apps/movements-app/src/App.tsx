import { HttpPlatformProvider, useApiClient, usePlatformClient, type PlatformClient } from '@bank-http/react';
import { useMemo, useState } from 'react';

import { createMovementsUseCases } from './application/use-cases';
import type { MovementsRepository } from './domain/ports/movements.repository';
import { createMovementsPlatformClient } from './infrastructure/http/movements-platform.factory';
import { createHttpMovementsRepository } from './infrastructure/http/repositories/http-movements.repository';
import { GlobalLoadingBar } from './presentation/components/GlobalLoadingBar';
import { MovementDetailPanel } from './presentation/components/MovementDetailPanel';
import { MovementForm } from './presentation/components/MovementForm';
import { MovementsList } from './presentation/components/MovementsList';
import {
    MovementsDependenciesProvider,
    useMovementsDependencies,
} from './presentation/context/MovementsDependenciesContext';
import { useMovementRoute } from './presentation/hooks/useMovementRoute';
import { SimulationStore, useSimulationStore, type SimulationMode } from './presentation/state/simulation.store';

const defaultSimulation = new SimulationStore();
const defaultPlatformClient = createMovementsPlatformClient(defaultSimulation);

function MovementsShell() {
    const platform = usePlatformClient();
    const { useCases, simulation } = useMovementsDependencies();
    const simState = useSimulationStore(simulation);

    const { movementId, openMovement, backToList } = useMovementRoute();
    const [notice, setNotice] = useState<string | null>(null);

    const handleMode = (mode: SimulationMode) => {
        setNotice(null);
        simulation.setMode(mode);
    };

    const handleClearCache = () => {
        platform.clear();
        simulation.clearError();
        backToList();
        setNotice('Sesión y caché limpiadas (client.clear()).');
        simulation.notifyRefresh();
    };

    const handleResetDemo = async () => {
        setNotice(null);
        simulation.setMode('normal');
        await useCases.resetDemoData.execute();
        backToList();
        setNotice('Datos simulados restaurados en @bank/mock-api.');
        simulation.notifyRefresh();
    };

    return (
        <>
            <GlobalLoadingBar />

            <header className="topbar">
                <div className="container topbar-inner">
                    <div className="brand">
                        <span className="brand-dot" />
                        <span>Banca Digital · Movimientos</span>
                        <span className="chip">React 19 + Hooks</span>
                    </div>
                    <div className="topbar-actions">
                        <button type="button" className="btn" onClick={handleClearCache}>
                            Limpiar caché
                        </button>
                        <button type="button" className="btn" onClick={() => void handleResetDemo()}>
                            Restaurar datos
                        </button>
                    </div>
                </div>
            </header>

            <section className="sim-bar">
                <div className="container sim-inner">
                    <span className="sim-label">Simulador de red (interceptor):</span>
                    <div className="sim-buttons">
                        <button
                            type="button"
                            className={`btn ${simState.mode === 'normal' ? 'btn-active' : ''}`}
                            onClick={() => handleMode('normal')}
                        >
                            Normal
                        </button>
                        <button
                            type="button"
                            className={`btn ${simState.mode === 'slow' ? 'btn-active' : ''}`}
                            onClick={() => handleMode('slow')}
                        >
                            Latencia 1.2s
                        </button>
                        <button
                            type="button"
                            className={`btn ${simState.mode === 'fail-503' ? 'btn-active' : ''}`}
                            onClick={() => handleMode('fail-503')}
                        >
                            Error 503 (con retry)
                        </button>
                        <button
                            type="button"
                            className={`btn ${simState.mode === 'fail-401' ? 'btn-active' : ''}`}
                            onClick={() => handleMode('fail-401')}
                        >
                            Error 401
                        </button>
                    </div>
                </div>
            </section>

            <main className="container main-content">
                {notice && (
                    <div className="notice-banner" role="status">
                        {notice}
                    </div>
                )}

                {simState.lastObservedError && (
                    <div className="telemetry-banner" role="status">
                        <div>
                            <strong>Observador global (onError):</strong> {simState.lastObservedError.code} (
                            {simState.lastObservedError.status ?? 'RED'}) — {simState.lastObservedError.message}
                            {simState.lastObservedError.correlationId && (
                                <span className="meta-ref"> · Ref: {simState.lastObservedError.correlationId}</span>
                            )}
                        </div>
                        <button type="button" className="btn" onClick={() => simulation.clearError()}>
                            Cerrar
                        </button>
                    </div>
                )}

                <div className="page-view">
                    {movementId ? (
                        <MovementDetailPanel
                            movementId={movementId}
                            onBack={backToList}
                            onDeleted={() => {
                                setNotice('Movimiento eliminado correctamente.');
                                backToList();
                            }}
                        />
                    ) : (
                        <div className="workspace-grid">
                            <MovementsList selectedId={null} onSelect={openMovement} />
                            <div className="side-stack">
                                <MovementForm onCreated={() => setNotice(null)} />
                            </div>
                        </div>
                    )}
                </div>
            </main>
        </>
    );
}

interface HexagonalCompositionProps {
    readonly simulation: SimulationStore;
    readonly repository?: MovementsRepository;
}

function HexagonalComposition({ simulation, repository }: HexagonalCompositionProps) {
    const api = useApiClient();
    const useCases = useMemo(
        () => createMovementsUseCases(repository ?? createHttpMovementsRepository(api)),
        [api, repository],
    );

    return (
        <MovementsDependenciesProvider useCases={useCases} simulation={simulation}>
            <MovementsShell />
        </MovementsDependenciesProvider>
    );
}

export interface AppProps {
    readonly client?: PlatformClient;
    readonly simulation?: SimulationStore;
    readonly repository?: MovementsRepository;
}

export function App({ client = defaultPlatformClient, simulation = defaultSimulation, repository }: AppProps) {
    return (
        <HttpPlatformProvider client={client}>
            <HexagonalComposition simulation={simulation} repository={repository} />
        </HttpPlatformProvider>
    );
}
