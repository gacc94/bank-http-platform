import { useHttpLoading } from '@bank-http/react';

export function GlobalLoadingBar() {
    const isLoading = useHttpLoading();

    if (!isLoading) {
        return null;
    }

    return (
        <div className="global-progress" role="progressbar" aria-label="Cargando solicitudes HTTP">
            <div className="global-progress-bar" />
        </div>
    );
}
