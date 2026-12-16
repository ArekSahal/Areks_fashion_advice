// GDPR export: returns everything Cloey stores about the signed-in user as JSON.
// Tables are read with the user's own token (RLS applies); photos are listed with 7-day signed links.
// When a new user-owned table or bucket is added, add it to USER_TABLES / the bucket loop (Platform review checks this).
import { createClient } from 'npm:@supabase/supabase-js@2';
import { fetchAllRows, listUserFiles } from '../_shared/account-data.ts';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

// table → column that holds the owner's user id, and the primary key (a stable order for paging)
const USER_TABLES: Record<string, { owner: string; key: string[] }> = {
  profiles: { owner: 'id', key: ['id'] },
  clothing_items: { owner: 'owner_id', key: ['id'] },
  wardrobe_photos: { owner: 'owner_id', key: ['id'] },
  outfits: { owner: 'owner_id', key: ['id'] },
  outfit_items: { owner: 'owner_id', key: ['outfit_id', 'item_id'] },
  api_usage: { owner: 'user_id', key: ['id'] },
};

const SIGNED_URL_SECONDS = 7 * 24 * 60 * 60;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

  const url = Deno.env.get('SUPABASE_URL')!;
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!;
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const authHeader = req.headers.get('Authorization') ?? '';

  const userClient = createClient(url, anonKey, { global: { headers: { Authorization: authHeader } } });
  const { data: auth, error: authError } = await userClient.auth.getUser();
  if (authError || !auth.user) return json({ error: 'unauthorized' }, 401);
  const user = auth.user;

  try {
    const tables: Record<string, unknown[]> = {};
    for (const [table, { owner, key }] of Object.entries(USER_TABLES)) {
      tables[table] = await fetchAllRows((from, to) => {
        let query = userClient.from(table).select('*').eq(owner, user.id);
        for (const column of key) query = query.order(column);
        return query.range(from, to);
      });
    }

    // Storage: every bucket uses {user_id}/… paths (docs/architecture.md).
    const admin = createClient(url, serviceKey);
    const files: { bucket: string; path: string; url: string }[] = [];
    for (const { bucket, paths } of await listUserFiles(admin.storage, user.id)) {
      for (const path of paths) {
        const { data, error } = await admin.storage.from(bucket).createSignedUrl(path, SIGNED_URL_SECONDS);
        if (error) throw error;
        files.push({ bucket, path, url: data.signedUrl });
      }
    }

    return json({
      format: 'cloey-export/1',
      exported_at: new Date().toISOString(),
      account: {
        id: user.id,
        email: user.email,
        created_at: user.created_at,
        last_sign_in_at: user.last_sign_in_at,
      },
      tables,
      files,
      notes: 'Photo links expire after 7 days. Export again for fresh links.',
    });
  } catch (e) {
    console.error('account-export failed', e);
    return json({ error: 'export_failed' }, 500);
  }
});
