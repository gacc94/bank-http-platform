import { describe, expect, it } from 'vitest';

import { isServerErrorStatus, isSuccessStatus } from '../../../src/http/status';

describe('internal HTTP status range predicates', () => {
    it('classifies 2xx boundaries accurately via isSuccessStatus', () => {
        const results = {
            s199: isSuccessStatus(199),
            s200: isSuccessStatus(200),
            s299: isSuccessStatus(299),
            s300: isSuccessStatus(300),
        };

        expect(results).toEqual({
            s199: false,
            s200: true,
            s299: true,
            s300: false,
        });
    });

    it('treats 500 and above fail-closed as server errors via isServerErrorStatus', () => {
        const results = {
            s499: isServerErrorStatus(499),
            s500: isServerErrorStatus(500),
            s599: isServerErrorStatus(599),
            s600: isServerErrorStatus(600),
        };

        expect(results).toEqual({
            s499: false,
            s500: true,
            s599: true,
            s600: true,
        });
    });
});
