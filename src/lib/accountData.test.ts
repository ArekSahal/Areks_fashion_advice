// Tests for the listing helpers behind account-export and account-delete (supabase/functions/_shared/account-data.ts).
import { describe, expect, it } from 'vitest';
import { PAGE_SIZE, type StorageApi, fetchAllRows, listUserFiles } from '../../supabase/functions/_shared/account-data';

const failure = new Error('storage down');

/** In-memory storage: bucket → file paths. Folders are derived from the paths, like Supabase Storage does. */
function fakeStorage(files: Record<string, string[]>, failOn?: { bucket: string; offset: number }): StorageApi {
  return {
    listBuckets: async () => ({ data: Object.keys(files).map((name) => ({ name })), error: null }),
    from: (bucket) => ({
      list: async (prefix, { limit, offset }) => {
        if (failOn?.bucket === bucket && failOn.offset === offset) return { data: null, error: failure };
        const entries = new Map<string, { name: string; id: string | null }>();
        for (const path of files[bucket] ?? []) {
          if (!path.startsWith(`${prefix}/`)) continue;
          const [name = '', ...rest] = path.slice(prefix.length + 1).split('/');
          entries.set(name, { name, id: rest.length > 0 ? null : path });
        }
        return { data: [...entries.values()].slice(offset, offset + limit), error: null };
      },
    }),
  };
}

describe('listUserFiles', () => {
  it('finds nested files in every bucket, only for this user', async () => {
    const storage = fakeStorage({
      'item-photos': ['u1/i1/clean.webp', 'u1/photos/p1/clean.webp', 'u2/i2/clean.webp'],
      'uploads-quarantine': ['u1/raw.jpg'],
    });
    expect(await listUserFiles(storage, 'u1')).toEqual([
      { bucket: 'item-photos', paths: ['u1/i1/clean.webp', 'u1/photos/p1/clean.webp'] },
      { bucket: 'uploads-quarantine', paths: ['u1/raw.jpg'] },
    ]);
  });

  it('reads every page', async () => {
    const paths = Array.from({ length: PAGE_SIZE + 5 }, (_, i) => `u1/${i}.webp`);
    const [bucket] = await listUserFiles(fakeStorage({ 'item-photos': paths }), 'u1');
    expect(bucket?.paths).toHaveLength(PAGE_SIZE + 5);
  });

  it('throws when buckets cannot be listed, instead of returning no files', async () => {
    const storage = { ...fakeStorage({}), listBuckets: async () => ({ data: null, error: failure }) };
    await expect(listUserFiles(storage, 'u1')).rejects.toBe(failure);
  });

  it('throws when listing returns neither data nor an error', async () => {
    const storage = { ...fakeStorage({}), listBuckets: async () => ({ data: null, error: null }) };
    await expect(listUserFiles(storage, 'u1')).rejects.toThrow('listBuckets');
  });

  it('throws when a later page fails', async () => {
    const paths = Array.from({ length: PAGE_SIZE + 5 }, (_, i) => `u1/${i}.webp`);
    const storage = fakeStorage({ 'item-photos': paths }, { bucket: 'item-photos', offset: PAGE_SIZE });
    await expect(listUserFiles(storage, 'u1')).rejects.toBe(failure);
  });

  it('refuses an empty user id', async () => {
    await expect(listUserFiles(fakeStorage({ 'item-photos': ['u1/a.webp'] }), '')).rejects.toThrow('missing user id');
  });
});

describe('fetchAllRows', () => {
  const all = Array.from({ length: 2300 }, (_, i) => i);

  it('returns every row across pages', async () => {
    expect(await fetchAllRows(async (from, to) => ({ data: all.slice(from, to + 1), error: null }))).toEqual(all);
  });

  it('still returns every row when the server caps pages below PAGE_SIZE', async () => {
    const capped = async (from: number, to: number) => ({ data: all.slice(from, Math.min(to + 1, from + 400)), error: null });
    expect(await fetchAllRows(capped)).toEqual(all);
  });

  it('throws on an error instead of returning what it has', async () => {
    const page = async (from: number, to: number) =>
      from === 0 ? { data: all.slice(from, to + 1), error: null } : { data: null, error: failure };
    await expect(fetchAllRows(page)).rejects.toBe(failure);
  });
});
