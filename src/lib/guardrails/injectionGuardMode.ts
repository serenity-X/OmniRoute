/**
 * The prompt-injection guard's mode resolution, shared by the guard itself and the
 * readiness report so both resolve the mode the same way.
 *
 * Priority: caller `options.mode` > dashboard `INJECTION_GUARD_MODE` DB override >
 * `INJECTION_GUARD_MODE` env > `INPUT_SANITIZER_MODE` env > `"warn"`. The DB read is
 * fail-safe: an unreadable flag store falls back to the env-based chain, exactly as
 * the guard always has.
 *
 * @module lib/guardrails/injectionGuardMode
 */
import { getFeatureFlagOverride } from "@/lib/db/featureFlags";

export function resolveInjectionGuardMode(
  explicit?: string,
  env: Record<string, string | undefined> = process.env
): string {
  let dbOverride: string | undefined;
  try {
    dbOverride = getFeatureFlagOverride("INJECTION_GUARD_MODE");
  } catch {
    dbOverride = undefined;
  }
  return explicit || dbOverride || env.INJECTION_GUARD_MODE || env.INPUT_SANITIZER_MODE || "warn";
}
