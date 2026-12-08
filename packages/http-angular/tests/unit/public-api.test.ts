import { describe, expect, it } from 'vitest';

import * as api from '../../src/index';

describe('@bank/http-angular public API surface', () => {
    it('maintains a stable, collision-free v1 export surface', () => {
        expect(Object.keys(api).toSorted()).toEqual([
            'HTTP_PLATFORM_CLIENT',
            'HttpError',
            'PlatformClient',
            'createPlatformClient',
            'injectApiClient',
            'injectHttpLoading',
            'injectMutation',
            'injectPlatformClient',
            'injectResource',
            'isHttpError',
            'isPlatformClient',
            'provideHttpPlatform',
            'withHttpErrorHandler',
            'withHttpErrorMapper',
            'withHttpInterceptors',
            'withHttpRetry',
        ]);
    });
});
