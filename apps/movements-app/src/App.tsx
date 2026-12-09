import { HttpPlatformProvider, useApiClient, usePlatformClient, type PlatformClient } from '@bank/http-react';
import { useState } from 'react';

import { GlobalLoadingBar } from './components/GlobalLoadingBar';
import { MovementDetailPanel } from './components/MovementDetailPanel';
import { MovementForm } from './components/MovementForm';
import { MovementsList } from './components/MovementsList';
import { SimulationStore, createMovementsPlatformClient, useSimulationStore, type SimulationMode } from './platform';

const defaultSimulation = new SimulationStore();
const defaultPlatformClient = createMovementsPlatformClient(defaultSimulation);

interface MovementsShellProps {
    readonly simulation: SimulationStore;
}

function MovementsShell({ simulation }: MovementsShellProps) {
    const api = useApiClient();
    const platform = usePlatformClient();
    const simState = useSimulationStore(simulation);

    const [selectedId, setSelectedId] = useState<string | null>(null);
    const [notice, setNotice] = useState<string | null>(null);

    const handleMode = (mode: SimulationMode) => {
        setNotice(null);
        simulation.setMode(mode);
    };

    const handleClearCache = () => {
        platform.clear();
        simulation.clearError();
        setSelectedId(null);
        setNotice('Caché de sesión limpiada (client.clear()).');
    };

    const handleResetDemo = async () => {
        setNotice(null);
        simulation.setMode('normal');
        await api.post('/reset');
        await Promise.all([platform.invalidate('/movements'), platform.invalidate('/accounts')]);
        setSelectedId(null);
        setNotice('Datos simulados restaurados en @bank/mock-api.');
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

                <div className="workspace-grid">
                    <MovementsList selectedId={selectedId} onSelect={setSelectedId} />
                    <div className="side-stack">
                        <MovementForm onCreated={(created) => setSelectedId(created.id)} />
                        <MovementDetailPanel movementId={selectedId} onDeleted={() => setSelectedId(null)} />
                    </div>
                </div>
            </main>
        </>
    );
}

export interface AppProps {
    readonly client?: PlatformClient;
    readonly simulation?: SimulationStore;
}

export function App({ client = defaultPlatformClient, simulation = defaultSimulation }: AppProps) {
    return (
        <HttpPlatformProvider client={client}>
            <MovementsShell simulation={simulation} />
        </HttpPlatformProvider>
    );
}
