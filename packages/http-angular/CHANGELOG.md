## 0.1.7 (2026-12-13)

This was a version bump only for @bank-http/angular to align it with other projects, there were no code changes.

## 0.1.6 (2026-12-13)

### 🚀 Features

- **apps:** ✨ validate API responses with Zod v4 Standard Schema and align React contracts ([1fb044f](https://github.com/gacc94/bank-http-platform/commit/1fb044f))
- **adapters:** ✨ wire Standard Schema v1 parse across Angular and React ([9d65015](https://github.com/gacc94/bank-http-platform/commit/9d65015))

### ❤️ Thank You

- Gustavo Caqui

## 0.1.5 (2026-12-12)

### 🚀 Features

- **http-angular:** ✨ accept arrays in withHttp* features and export error types ([9ad6223](https://github.com/gacc94/bank-http-platform/commit/9ad6223))
- **packages:** ✨ add typed HttpError<TReason>, RFC 9457 problemDetailsMapper, and safe() helper ([698149b](https://github.com/gacc94/bank-http-platform/commit/698149b))
- **packages:** ✨ accept errorMapper and onError arrays directly in HttpClientConfig ([dfe4452](https://github.com/gacc94/bank-http-platform/commit/dfe4452))
- **packages:** ✨ harden HTTP error outcome taxonomy, mapper safety, and modularize errors ([e29e15b](https://github.com/gacc94/bank-http-platform/commit/e29e15b))

### 🩹 Fixes

- **packages:** 🐛 harden post-2xx error outcomes, monotonic refinement, and write-abort telemetry ([dd672ab](https://github.com/gacc94/bank-http-platform/commit/dd672ab))

### ❤️ Thank You

- Gustavo Caqui

## 0.1.4 (2026-12-12)

### 🚀 Features

- **packages:** ✨ harden HTTP security, retry safety, error serialization and PATCH support ([d82086f](https://github.com/gacc94/bank-http-platform/commit/d82086f))

### ❤️ Thank You

- Gustavo Caqui

## 0.1.3 (2026-12-10)

### 🩹 Fixes

- **adapters:** 🐛 harden Angular lifecycle, SSR PendingTasks, retry merge and loading ([c385ee3](https://github.com/gacc94/bank-http-platform/commit/c385ee3))

### ❤️ Thank You

- Gustavo Caqui

## 0.1.2 (2026-12-10)

### 🚀 Features

- **http-angular:** ✨ add ng-add schematic to configure provideHttpPlatform ([5ba5111](https://github.com/gacc94/bank-http-platform/commit/5ba5111))

### ❤️ Thank You

- Gustavo Caqui

## 0.1.1 (2026-12-10)

### 🚀 Features

- **packages:** ✨ migrate scope to @bank-http/* and enable npmjs OIDC release ([85178cd](https://github.com/gacc94/bank-http-platform/commit/85178cd))
- **adapters:** ✨ re-export encodePath from Angular and React adapters ([258292a](https://github.com/gacc94/bank-http-platform/commit/258292a))
- **movements-app:** ✨ add React 19 Vite consumer app using @bank/http-react ([2476f84](https://github.com/gacc94/bank-http-platform/commit/2476f84))
- **accounts-app:** ✨ add Angular 22 standalone consumer app using @bank/http-angular ([0f17555](https://github.com/gacc94/bank-http-platform/commit/0f17555))
- **mock-api:** ✨ implement Express 5 simulated banking REST API with tests ([473cb75](https://github.com/gacc94/bank-http-platform/commit/473cb75))
- **http-react:** ✨ implement thin React adapter with hooks, provider, tests, and README ([ba68d05](https://github.com/gacc94/bank-http-platform/commit/ba68d05))
- **http-angular:** ✨ align injectResource/injectMutation and guard post-destroy callbacks ([837dcc4](https://github.com/gacc94/bank-http-platform/commit/837dcc4))
- **http-angular:** ✨ pass resolved key to fetcher, lock type API, and polish docs ([436a974](https://github.com/gacc94/bank-http-platform/commit/436a974))
- **http-angular:** ✨ implement Angular Signals and DI adapter package ([ec6471a](https://github.com/gacc94/bank-http-platform/commit/ec6471a))
- **http-core:** ✨ support Fetch credentials and document security boundaries ADR ([fdcc178](https://github.com/gacc94/bank-http-platform/commit/fdcc178))

### 🩹 Fixes

- **ci:** 🐛 drop mutually exclusive --yes with --skip-publish in nx release ([e80d800](https://github.com/gacc94/bank-http-platform/commit/e80d800))
- **http-core:** 🐛 harden URL validation, error sanitization, clear() and CSPRNG idempotency ([405d4b9](https://github.com/gacc94/bank-http-platform/commit/405d4b9))
- **http-core:** 🐛 add UNKNOWN_ERROR taxonomy and isolate mapper and observer errors ([a441916](https://github.com/gacc94/bank-http-platform/commit/a441916))
- **http-core:** 🐛 fix invalidation race, sync throws, abort hook, and exports ([f9bf2e2](https://github.com/gacc94/bank-http-platform/commit/f9bf2e2))

### ❤️ Thank You

- Gustavo Caqui