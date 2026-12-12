// Maximum safe 32-bit signed integer delay accepted by `setTimeout` (~24.8 days).
// Passing `Infinity`, `0`, or values above this ceiling overflows `setTimeout` to 1ms.
const MAX_SAFE_TIMER_MS = 2_147_483_647;

/**
 * Validates whether a millisecond duration can be safely passed to `setTimeout`
 * without overflowing its 32-bit signed integer ceiling or firing immediately.
 */
export function isValidTimerMs(ms: number | undefined): ms is number {
    return typeof ms === 'number' && Number.isFinite(ms) && ms > 0 && ms <= MAX_SAFE_TIMER_MS;
}
