// Shared paid-API usage log (AGENTS.md → Costs). Writes one row per provider call to public.api_usage
// (migration 20261113073121_ai_usage_to_api_usage: user_id, feature, provider, model, units, unit, input_tokens,
// output_tokens, cost_estimate_usd, ok, created_at). Callers must treat a failed log as "don't call the provider",
// so no paid call ever goes unlogged or uncapped (e.g. before that table exists).

// Structural type (as in vertex.ts), so this file has no npm: import and can be unit tested with vitest.
// deno-lint-ignore no-explicit-any
type Admin = { from: (table: string) => any };

export type UsageRow = {
  /** Optional, so a caller that logs before the call can mark the same row failed afterwards. */
  id?: string;
  user_id: string;
  feature: string;
  provider: string;
  model: string;
  units?: number;
  unit: 'tokens' | 'credits' | 'calls';
  input_tokens?: number;
  output_tokens?: number;
  cost_estimate_usd?: number;
};

/** Number of calls for this user + feature in the last 24 hours, or null if it can't be counted. */
export async function usageLast24h(admin: Admin, userId: string, feature: string): Promise<number | null> {
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const { count, error } = await admin
    .from('api_usage')
    .select('user_id', { count: 'exact', head: true })
    .eq('user_id', userId)
    .eq('feature', feature)
    .gte('created_at', since);
  // A missing count without an error also means "unknown", never 0.
  if (error || typeof count !== 'number') {
    console.warn('usage: count failed', feature, error?.message ?? 'no count returned');
    return null;
  }
  return count;
}

/** Logs one call. Returns false (with a warning) if the row couldn't be written. */
export async function logUsage(admin: Admin, row: UsageRow): Promise<boolean> {
  const { error } = await admin.from('api_usage').insert(row);
  if (error) {
    console.warn('usage: log failed', row.feature, error.message);
    return false;
  }
  return true;
}

/** Marks a row logged before a provider call as failed (ok = false), e.g. after a timeout or an error status. */
export async function markUsageFailed(admin: Admin, id: string): Promise<void> {
  const { error } = await admin.from('api_usage').update({ ok: false }).eq('id', id);
  if (error) console.warn('usage: mark failed did not save', error.message);
}
