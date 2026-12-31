export interface HealthCheckEnv {
  SUPABASE_URL: string;
  /** The public anon key, the same one the app uses. Never service_role. */
  SUPABASE_ANON_KEY: string;
}

export interface HealthCheckOptions {
  /** One attempt per entry plus a first one; each entry is the wait before a retry. */
  retryDelaysMs?: readonly number[];
  timeoutMs?: number;
}

export interface HealthCheckSuccess {
  attempts: number;
  durationMs: number;
  /** The database's own clock, which proves Postgres itself answered. */
  databaseTime: string;
}

const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_RETRY_DELAYS_MS = [2_000, 10_000];

/** `retryable` is false when trying again cannot help, e.g. a rejected key. */
class AttemptError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
  ) {
    super(message);
  }
}

function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500;
}

async function attempt(env: HealthCheckEnv, timeoutMs: number): Promise<string> {
  // POST so that no cache can answer on the database's behalf. PostgREST still
  // runs a STABLE function in a read-only transaction.
  const response = await fetch(
    new URL("/rest/v1/rpc/db_health_check", env.SUPABASE_URL),
    {
      method: "POST",
      headers: {
        apikey: env.SUPABASE_ANON_KEY,
        Authorization: `Bearer ${env.SUPABASE_ANON_KEY}`,
        "Content-Type": "application/json",
      },
      body: "{}",
      signal: AbortSignal.timeout(timeoutMs),
    },
  );
  const body = await response.text();

  if (!response.ok) {
    throw new AttemptError(
      `HTTP ${response.status}: ${body.slice(0, 300)}`,
      isRetryableStatus(response.status),
    );
  }

  // A 200 alone is not proof: a gateway or "paused" page could return one.
  let value: unknown;
  try {
    value = JSON.parse(body);
  } catch {
    value = undefined;
  }
  if (typeof value !== "string" || Number.isNaN(Date.parse(value))) {
    throw new AttemptError("Response was not a database timestamp", true);
  }
  return value;
}

/** Runs the check, retrying brief failures. Rejects once it has given up. */
export async function runHealthCheck(
  env: HealthCheckEnv,
  options: HealthCheckOptions = {},
): Promise<HealthCheckSuccess> {
  const { retryDelaysMs = DEFAULT_RETRY_DELAYS_MS, timeoutMs = DEFAULT_TIMEOUT_MS } =
    options;

  if (!env.SUPABASE_URL || !env.SUPABASE_ANON_KEY) {
    throw new Error("SUPABASE_URL or SUPABASE_ANON_KEY is not configured on this Worker");
  }

  const startedAt = Date.now();
  for (let attempts = 1; ; attempts += 1) {
    try {
      const databaseTime = await attempt(env, timeoutMs);
      return { attempts, durationMs: Date.now() - startedAt, databaseTime };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      // Anything fetch itself throws (network, DNS, timeout) is worth a retry.
      const retryable = !(error instanceof AttemptError) || error.retryable;
      const delayMs = retryDelaysMs[attempts - 1];

      if (!retryable || delayMs === undefined) {
        throw new Error(`Failed after ${attempts} attempt(s): ${message}`);
      }
      console.warn({
        event: "db_health_check",
        outcome: "retrying",
        attempts,
        error: message,
      });
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
}
