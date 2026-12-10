// Quick connection check for the Supabase project.
// Usage: node test-supabase.js
// Needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in the environment or .env.

require('dotenv').config({ quiet: true });
const { createClient } = require('@supabase/supabase-js');

async function test() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY;

  if (!url || !key) {
    console.error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.');
    process.exit(1);
  }

  const supabase = createClient(url, key, { auth: { persistSession: false } });

  const { count: profiles, error: profilesError } = await supabase
    .from('profiles').select('id', { count: 'exact', head: true });
  if (profilesError) console.error('profiles:', profilesError.message);
  else console.log('profiles:', profiles);

  const { data: threads, error: threadsError } = await supabase
    .from('threads')
    .select('id,forum_id,title,created_at')
    .order('created_at', { ascending: false })
    .limit(5);

  if (threadsError) {
    console.error('threads:', threadsError.message);
  } else {
    (threads || []).forEach((thread) => {
      console.log(`Thread "${thread.title}" in ${thread.forum_id} at ${thread.created_at}`);
    });
    if (!threads || threads.length === 0) console.log('threads: no rows yet');
  }

  const { data: config, error: configError } = await supabase
    .from('app_config').select('key,value').eq('key', 'forum_sync').maybeSingle();

  if (configError) console.error('app_config:', configError.message);
  else console.log('forum_sync checkpoint:', config ? config.value : 'not set');

  process.exit(0);
}

test();
