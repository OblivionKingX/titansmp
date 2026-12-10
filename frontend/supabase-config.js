// Supabase project settings for TitanNetwork.
// The publishable (anon) key is safe to ship in the browser, exactly like the
// old Firebase web config was. Never put the secret / service_role key here.
//
// Change these two values to point the site at another Supabase project.

export const SUPABASE_URL = "https://xlxnmitnwqzvkccodeyd.supabase.co";
export const SUPABASE_ANON_KEY = "sb_publishable_lnOa4VcHqZi9aXSkPfhosg_jEo1anQp";

// Public bucket that holds profile pictures.
export const SUPABASE_BUCKET = "avatars";

export const supabaseConfig = {
  url: SUPABASE_URL,
  anonKey: SUPABASE_ANON_KEY,
  bucket: SUPABASE_BUCKET
};
