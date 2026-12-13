## 0.1.7 (2026-12-13)

This was a version bump only, there were no code changes.

## 0.1.6 (2026-12-13)

### 🚀 Features

- **adapters:** ✨ wire Standard Schema v1 parse across Angular and React ([9d65015](https://github.com/gacc94/bank-http-platform/commit/9d65015))
- **apps:** ✨ validate API responses with Zod v4 Standard Schema and align React contracts ([1fb044f](https://github.com/gacc94/bank-http-platform/commit/1fb044f))
- **apps:** ✨ enable View Transitions API across Angular and React views ([bb64a2f](https://github.com/gacc94/bank-http-platform/commit/bb64a2f))
- **http-core:** ✨ support Standard Schema v1 in response parse ([2f82ba4](https://github.com/gacc94/bank-http-platform/commit/2f82ba4))

### 🩹 Fixes

- **http-core:** 🐛 align StandardSchemaV1 validate signature with spec v1.1 Options ([d022182](https://github.com/gacc94/bank-http-platform/commit/d022182))
- **http-core:** 🐛 hide validation issues from enumeration and reject async fn parsers ([29474cc](https://github.com/gacc94/bank-http-platform/commit/29474cc))

### ❤️ Thank You

- Gustavo Caqui

## 0.1.5 (2026-12-12)

### 🚀 Features

- **http-angular:** ✨ accept arrays in withHttp* features and export error types ([9ad6223](https://github.com/gacc94/bank-http-platform/commit/9ad6223))
- **packages:** ✨ harden HTTP error outcome taxonomy, mapper safety, and modularize errors ([e29e15b](https://github.com/gacc94/bank-http-platform/commit/e29e15b))
- **packages:** ✨ accept errorMapper and onError arrays directly in HttpClientConfig ([dfe4452](https://github.com/gacc94/bank-http-platform/commit/dfe4452))
- **packages:** ✨ add typed HttpError<TReason>, RFC 9457 problemDetailsMapper, and safe() helper ([698149b](https://github.com/gacc94/bank-http-platform/commit/698149b))

### 🩹 Fixes

- **http-core:** 🐛 require server status evidence to refine unknown outcome to succeeded ([1d08c0d](https://github.com/gacc94/bank-http-platform/commit/1d08c0d))
- **http-core:** 🐛 keep isServerErrorStatus fail-closed for status >= 500 and add boundary tests ([003442e](https://github.com/gacc94/bank-http-platform/commit/003442e))
- **http-core:** 🐛 classify unknown 5xx statuses as outcome unknown (fail-closed) ([61e01fa](https://github.com/gacc94/bank-http-platform/commit/61e01fa))
- **http-core:** 🐛 treat non-HTTP status <= 0 as outcome unknown in inferStatusOutcome ([47721f4](https://github.com/gacc94/bank-http-platform/commit/47721f4))
- **http-core:** 🐛 classify status 0 as NETWORK_ERROR and invalid statuses (< 100 / NaN) fail-closed ([d80d960](https://github.com/gacc94/bank-http-platform/commit/d80d960))
- **http-core:** 🐛 require valid HTTP status (>= 100 integer) for hasServerEvidence in finalizeError ([5d8dc51](https://github.com/gacc94/bank-http-platform/commit/5d8dc51))
- **http-core:** 🐛 require valid HTTP status in problemDetailsMapper before extracting reason ([ffd967d](https://github.com/gacc94/bank-http-platform/commit/ffd967d))
- **packages:** 🐛 harden post-2xx error outcomes, monotonic refinement, and write-abort telemetry ([dd672ab](https://github.com/gacc94/bank-http-platform/commit/dd672ab))

### ❤️ Thank You

- Gustavo Caqui

## 0.1.4 (2026-12-12)

### 🚀 Features

- **http-core:** ✨ coalesce re-entrant notifications and add onListenerError option ([7ca5d5b](https://github.com/gacc94/bank-http-platform/commit/7ca5d5b))
- **packages:** ✨ harden HTTP security, retry safety, error serialization and PATCH support ([d82086f](https://github.com/gacc94/bank-http-platform/commit/d82086f))

### 🩹 Fixes

- **http-core:** 🐛 harden Subscribable lifecycle, ExternalStore contract and snapshot tests ([a535803](https://github.com/gacc94/bank-http-platform/commit/a535803))
- **http-core:** 🐛 sanitize telemetry URLs in HttpErrorContext and deduplicate retry safety ([f04427b](https://github.com/gacc94/bank-http-platform/commit/f04427b))
- **http-core:** 🐛 harden URL validation, encodePath, header normalization and allowedOrigins ([7ee9078](https://github.com/gacc94/bank-http-platform/commit/7ee9078))

### ❤️ Thank You

- Gustavo Caqui

## 0.1.3 (2026-12-10)

### 🚀 Features

- **http-core:** ✨ add isInactiveResourceInput and hashResourceInput helpers ([889ddf2](https://github.com/gacc94/bank-http-platform/commit/889ddf2))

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

- **accounts-app:** ✨ add Angular 22 standalone consumer app using @bank/http-angular ([0f17555](https://github.com/gacc94/bank-http-platform/commit/0f17555))
- **adapters:** ✨ re-export encodePath from Angular and React adapters ([258292a](https://github.com/gacc94/bank-http-platform/commit/258292a))
- **http-angular:** ✨ implement Angular Signals and DI adapter package ([ec6471a](https://github.com/gacc94/bank-http-platform/commit/ec6471a))
- **http-angular:** ✨ pass resolved key to fetcher, lock type API, and polish docs ([436a974](https://github.com/gacc94/bank-http-platform/commit/436a974))
- **http-angular:** ✨ align injectResource/injectMutation and guard post-destroy callbacks ([837dcc4](https://github.com/gacc94/bank-http-platform/commit/837dcc4))
- **http-core:** ✨ implement framework-agnostic HTTP and state core ([90044fb](https://github.com/gacc94/bank-http-platform/commit/90044fb))
- **http-core:** ✨ support Fetch credentials and document security boundaries ADR ([fdcc178](https://github.com/gacc94/bank-http-platform/commit/fdcc178))
- **http-core:** ✨ add immutable HttpError.with() helper ([2457bb8](https://github.com/gacc94/bank-http-platform/commit/2457bb8))
- **http-core:** ✨ add URL key derivation, resource shorthand, and error composition helpers ([d2aaaea](https://github.com/gacc94/bank-http-platform/commit/d2aaaea))
- **http-core:** ✨ add declarative ResourceRequest, parse mapper, and auto-unwrap ([f7f0415](https://github.com/gacc94/bank-http-platform/commit/f7f0415))
- **http-core:** ✨ harden retry resilience, deadlineMs, Idempotency-Key, and ApiClient parse ([451a20f](https://github.com/gacc94/bank-http-platform/commit/451a20f))
- **http-react:** ✨ implement thin React adapter with hooks, provider, tests, and README ([ba68d05](https://github.com/gacc94/bank-http-platform/commit/ba68d05))
- **mock-api:** ✨ implement Express 5 simulated banking REST API with tests ([473cb75](https://github.com/gacc94/bank-http-platform/commit/473cb75))
- **movements-app:** ✨ add React 19 Vite consumer app using @bank/http-react ([2476f84](https://github.com/gacc94/bank-http-platform/commit/2476f84))
- **packages:** ✨ migrate scope to @bank-http/* and enable npmjs OIDC release ([85178cd](https://github.com/gacc94/bank-http-platform/commit/85178cd))

### 🩹 Fixes

- **ci:** 🐛 drop mutually exclusive --yes with --skip-publish in nx release ([e80d800](https://github.com/gacc94/bank-http-platform/commit/e80d800))
- **http-core:** 🐛 fix invalidation race, sync throws, abort hook, and exports ([f9bf2e2](https://github.com/gacc94/bank-http-platform/commit/f9bf2e2))
- **http-core:** 🐛 add UNKNOWN_ERROR taxonomy and isolate mapper and observer errors ([a441916](https://github.com/gacc94/bank-http-platform/commit/a441916))
- **http-core:** 🐛 isolate callbacks, listeners, async onError, and serialization edge cases ([f792422](https://github.com/gacc94/bank-http-platform/commit/f792422))
- **http-core:** 🐛 harden resource state, cache keys, correlationId, and callback errors ([b391ab3](https://github.com/gacc94/bank-http-platform/commit/b391ab3))
- **http-core:** 🐛 align overridden correlationId and use null-prototype loading map ([122a9c6](https://github.com/gacc94/bank-http-platform/commit/122a9c6))
- **http-core:** 🐛 snapshot tuple resource keys and use null-prototype header maps ([bfbb18b](https://github.com/gacc94/bank-http-platform/commit/bfbb18b))
- **http-core:** 🐛 tag key types against collisions and track empty loading keys ([c47e93a](https://github.com/gacc94/bank-http-platform/commit/c47e93a))
- **http-core:** 🐛 validate serializable resource keys and preserve repeated query order ([d28ba59](https://github.com/gacc94/bank-http-platform/commit/d28ba59))
- **http-core:** 🐛 preserve sparse array holes in resource key hashing ([b3f7d55](https://github.com/gacc94/bank-http-platform/commit/b3f7d55))
- **http-core:** 🐛 reject symbol-keyed properties in resource keys ([5d96627](https://github.com/gacc94/bank-http-platform/commit/5d96627))
- **http-core:** 🐛 avoid Illegal invocation on browser FetchTransport ([daacede](https://github.com/gacc94/bank-http-platform/commit/daacede))
- **http-core:** 🐛 preserve raw non-OK bodies and support all Fetch BodyInit types ([78044d9](https://github.com/gacc94/bank-http-platform/commit/78044d9))
- **http-core:** 🐛 harden URL origin security, crypto idempotency, streams, and cache lifecycle ([385ff95](https://github.com/gacc94/bank-http-platform/commit/385ff95))
- **http-core:** 🐛 harden URL validation, error sanitization, clear() and CSPRNG idempotency ([405d4b9](https://github.com/gacc94/bank-http-platform/commit/405d4b9))
- **http-react:** 🐛 keep inline parse callbacks referentially stable across useResource re-renders ([dd2c6d9](https://github.com/gacc94/bank-http-platform/commit/dd2c6d9))
- **mock-api:** 🐛 point start script to dist/server.mjs ([465bc1f](https://github.com/gacc94/bank-http-platform/commit/465bc1f))

### ❤️ Thank You

- Gustavo Caqui