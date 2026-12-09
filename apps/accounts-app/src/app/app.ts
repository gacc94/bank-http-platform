import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { RouterLink, RouterOutlet } from '@angular/router';
import { injectApiClient, injectHttpLoading, injectPlatformClient } from '@bank/http-angular';

import { SimulationControls, type SimulationMode } from './services/simulation-controls';

@Component({
    selector: 'app-root',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [RouterLink, RouterOutlet],
    templateUrl: './app.html',
    styleUrl: './app.css',
})
export class App {
    private readonly api = injectApiClient();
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
        this.statusNotice.set('Caché de sesión limpiada (client.clear()).');
    }

    protected async resetDemoData(): Promise<void> {
        this.statusNotice.set(null);
        this.simulation.setMode('normal');
        await this.api.post('/reset');
        await this.platform.invalidate('/accounts');
        this.statusNotice.set('Datos simulados restaurados en @bank/mock-api.');
    }
}
