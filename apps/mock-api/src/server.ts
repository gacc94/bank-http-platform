import { createApp } from './app';

const PORT = Number(process.env['PORT'] ?? 3001);
const app = createApp();

app.listen(PORT, () => {
    // oxlint-disable-next-line no-console
    console.info(`@bank/mock-api listening on http://localhost:${PORT}/api`);
});
