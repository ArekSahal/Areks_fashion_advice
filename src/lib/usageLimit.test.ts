// Daily limits on paid calls (supabase/functions/_shared/usage.ts): a failed count must never look like "0 used".
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { usageLast24h } from '../../supabase/functions/_shared/usage.ts';

type Reply = { count: number | null; error: { message: string } | null };

function fakeAdmin(reply: Reply) {
  const filters: [string, unknown][] = [];
  const query = {
    select: () => query,
    eq: (column: string, value: unknown) => {
      filters.push([column, value]);
      return query;
    },
    gte: async () => reply,
  };
  return { admin: { from: () => query }, filters };
}

afterEach(() => vi.restoreAllMocks());

describe('usageLast24h', () => {
  it('counts the calls of one user and feature', async () => {
    const { admin, filters } = fakeAdmin({ count: 7, error: null });
    expect(await usageLast24h(admin, 'user-1', 'tag_item')).toBe(7);
    expect(filters).toEqual([['user_id', 'user-1'], ['feature', 'tag_item']]);
  });

  it('returns null, not 0, when the count fails', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { admin } = fakeAdmin({ count: null, error: { message: 'timeout' } });
    expect(await usageLast24h(admin, 'user-1', 'tag_item')).toBeNull();
  });

  it('returns null when there is no count and no error', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { admin } = fakeAdmin({ count: null, error: null });
    expect(await usageLast24h(admin, 'user-1', 'tag_item')).toBeNull();
  });
});

describe('tag-item', () => {
  it('checks both the failed count and the limit before the AI call', () => {
    const source = readFileSync(join(process.cwd(), 'supabase/functions/tag-item/index.ts'), 'utf8');
    const call = source.indexOf('await callModel(');
    for (const check of ['if (used === null) return', 'if (used >= DAILY_LIMIT) return']) {
      const at = source.indexOf(check);
      expect(at).toBeGreaterThan(-1);
      expect(at).toBeLessThan(call);
    }
  });
});
