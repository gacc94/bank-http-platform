import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { RouterLink, RouterOutlet } from '@angular/router';
import { injectHttpLoading, injectPlatformClient } from '@bank-http/angular';

import { ResetDemoDataUseCase } from './application/use-cases/reset-demo-data.use-case';
import { SimulationControls, type SimulationMode } from './presentation/state/simulation-controls';

@Component({
    selector: 'app-root',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [RouterLink, RouterOutlet],
    templateUrl: './app.html',
    styleUrl: './app.css',
})
export class App {
    private readonly resetDemoDataUseCase = inject(ResetDemoDataUseCase);
    private readonly platform = injectPlatformClient();

    protected readonly simulation = inject(SimulationControls);
    protected readonly isGlobalLoading = injectHttpLoading();
    protected readonly statusNotice = signal<string | null>(null);

    protected setMode(mode: SimulationMode): void {
        this.statusNotice.set(null);
        this.simulation.setMode(mode);
    }

    protected clearCache(): void {
        this.platform.clear();
        this.simulation.clearError();
        this.simulation.notifyRefresh();
        this.statusNotice.set('Sesión y caché limpiadas (client.clear()).');
    }

    protected async resetDemoData(): Promise<void> {
        this.statusNotice.set(null);
        this.simulation.setMode('normal');
        await this.resetDemoDataUseCase.execute();
        this.simulation.notifyRefresh();
        this.statusNotice.set('Datos simulados restaurados en @bank/mock-api.');
    }
}
