import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
    plugins: [react()],
    optimizeDeps: {
        // Exclude local workspace libraries so rebuilt dist/ files reload immediately in dev.
        exclude: ['@bank-http/react', '@bank-http/core'],
    },
    server: {
        port: 4300,
    },
});
