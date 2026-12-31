import { runHealthCheck, type HealthCheckEnv } from "./healthCheck.ts";

/**
 * Entry point for the Cron Trigger in ../wrangler.jsonc. There is no `fetch`
 * handler on purpose: nothing on the internet can start this Worker.
 */
export default {
  async scheduled(controller: { cron: string }, env: HealthCheckEnv): Promise<void> {
    const base = { event: "db_health_check", cron: controller.cron };
    try {
      const result = await runHealthCheck(env);
      console.log({ ...base, outcome: "success", ...result });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error({ ...base, outcome: "failure", error: message });
      // Rethrow so Cloudflare also marks the run itself as failed.
      throw error;
    }
  },
};
