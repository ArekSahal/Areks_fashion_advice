// Listing helpers for account-export and account-delete. Every function here reads all pages and throws on any error:
// a silently short list would leave photos behind after a delete, or drop data from an export.
// Paging is by offset, not a snapshot: rows or files changed on another device mid-read can be missed or repeated.
// No npm/Deno imports, so Vitest can run it (src/lib/accountData.test.ts).

export const PAGE_SIZE = 1000;

type Result<T> = { data: T[] | null; error: unknown };

/** The part of supabase-js `client.storage` used here. */
export interface StorageApi {
  listBuckets(): PromiseLike<Result<{ name: string }>>;
  from(bucket: string): {
    list(prefix: string, options: { limit: number; offset: number }): PromiseLike<Result<{ name: string; id: string | null }>>;
  };
}

function rows<T>({ data, error }: Result<T>, what: string): T[] {
  if (error) throw error;
  if (!data) throw new Error(`${what}: no data returned`);
  return data;
}

/** Every file under prefix in one bucket (recursively, all pages). */
async function listFiles(storage: StorageApi, bucket: string, prefix: string): Promise<string[]> {
  const out: string[] = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const page = rows(await storage.from(bucket).list(prefix, { limit: PAGE_SIZE, offset }), `list ${bucket}`);
    for (const entry of page) {
      const path = `${prefix}/${entry.name}`;
      if (entry.id === null) out.push(...(await listFiles(storage, bucket, path))); // folder
      else out.push(path);
    }
    if (page.length < PAGE_SIZE) return out;
  }
}

/** Every file the user owns, per bucket. All buckets use {user_id}/… paths (docs/architecture.md). */
export async function listUserFiles(storage: StorageApi, userId: string): Promise<{ bucket: string; paths: string[] }[]> {
  // An empty prefix would list every user's files.
  if (!userId) throw new Error('listUserFiles: missing user id');
  const buckets = rows(await storage.listBuckets(), 'listBuckets');
  const out: { bucket: string; paths: string[] }[] = [];
  for (const { name } of buckets) out.push({ bucket: name, paths: await listFiles(storage, name, userId) });
  return out;
}

/**
 * Every row of a query. `fetchPage` gets an inclusive range and must use a stable order.
 * Reads until a page is empty instead of until it is short, because the API may cap pages below PAGE_SIZE (max_rows).
 */
export async function fetchAllRows<T>(fetchPage: (from: number, to: number) => PromiseLike<Result<T>>): Promise<T[]> {
  const out: T[] = [];
  for (;;) {
    const page = rows(await fetchPage(out.length, out.length + PAGE_SIZE - 1), 'fetchAllRows');
    if (page.length === 0) return out;
    out.push(...page);
  }
}
