import { describe, expect, it, vi } from 'vitest';

import { tryGenerateCryptoUuid } from '../../../src/utils/crypto';

const UUID_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

describe('tryGenerateCryptoUuid', () => {
    it('generates a valid UUIDv4 when Web Crypto is available', () => {
        const uuid = tryGenerateCryptoUuid();

        expect(uuid).toMatch(UUID_V4_RE);
    });

    it('falls back to crypto.getRandomValues when randomUUID is unavailable', () => {
        const originalCrypto = globalThis.crypto;
        const cryptoSpy = vi.spyOn(globalThis, 'crypto', 'get').mockReturnValue({
            getRandomValues: originalCrypto.getRandomValues.bind(originalCrypto),
        } as unknown as Crypto);
        try {
            const uuid = tryGenerateCryptoUuid();

            expect(uuid).toMatch(UUID_V4_RE);
        } finally {
            cryptoSpy.mockRestore();
        }
    });

    it('returns undefined when no Web Crypto CSPRNG is available', () => {
        const cryptoSpy = vi.spyOn(globalThis, 'crypto', 'get').mockReturnValue(undefined as unknown as Crypto);
        try {
            const uuid = tryGenerateCryptoUuid();

            expect(uuid).toBeUndefined();
        } finally {
            cryptoSpy.mockRestore();
        }
    });
});
