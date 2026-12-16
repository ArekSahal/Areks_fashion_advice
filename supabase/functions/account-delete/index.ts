// GDPR delete: permanently removes the signed-in user's account and everything they own.
// Order: storage files under {user_id}/ in every bucket → auth user (rows cascade via owner foreign keys).
// api_usage rows stay for cost totals; their user_id is set to null by the foreign key (on delete set null).
// Rules for shared data (messages, listings) are in docs/architecture.md and get added here when those tables exist.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { listUserFiles } from '../_shared/account-data.ts';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

  const body = await req.json().catch(() => ({}));
  if (body?.confirm !== 'DELETE') return json({ error: 'confirmation_required' }, 400);

  const url = Deno.env.get('SUPABASE_URL')!;
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!;
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

  const userClient = createClient(url, anonKey, {
    global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
  });
  const { data: auth, error: authError } = await userClient.auth.getUser();
  if (authError || !auth.user) return json({ error: 'unauthorized' }, 401);
  const userId = auth.user.id;

  const admin = createClient(url, serviceKey);
  try {
    // 1. Photos and other files. Listing throws if it is incomplete, so the account is never deleted with photos left.
    let filesRemoved = 0;
    for (const { bucket, paths } of await listUserFiles(admin.storage, userId)) {
      for (let i = 0; i < paths.length; i += 100) {
        const { error } = await admin.storage.from(bucket).remove(paths.slice(i, i + 100));
        if (error) throw error;
      }
      filesRemoved += paths.length;
    }

    // 2. The account itself; profiles and other owned rows cascade.
    const { error } = await admin.auth.admin.deleteUser(userId);
    if (error) throw error;

    console.log(`account-delete: removed user ${userId} and ${filesRemoved} files`);
    return json({ deleted: true, files_removed: filesRemoved });
  } catch (e) {
    console.error('account-delete failed', e);
    return json({ error: 'delete_failed' }, 500);
  }
});
