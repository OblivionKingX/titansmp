// Supabase project settings for VireonNetwork.
// The publishable (anon) key is safe to ship in the browser, exactly like the
// old Firebase web config was. Never put the secret / service_role key here.
//
// Change these two values to point the site at another Supabase project.

export const SUPABASE_URL = "https://xlxnmitnwqzvkccodeyd.supabase.co";
export const SUPABASE_ANON_KEY = "sb_publishable_lnOa4VcHqZi9aXSkPfhosg_jEo1anQp";

// Public bucket that holds profile pictures.
export const SUPABASE_BUCKET = "avatars";

// Firebase is used only for the Google account picker. This web config is public,
// exactly like the old Firebase config on the site. Supabase verifies the Google
// ID token; no client secret is ever put in the browser.
export const FIREBASE_WEB_CONFIG = {
  apiKey: "AIzaSyB3FVgVVOAkxXCWUrRJZBdV03jS1KiCcn8",
  authDomain: "titannetwork-27026.firebaseapp.com",
  projectId: "titannetwork-27026"
};

// Web OAuth client ID for the same Firebase project.
export const GOOGLE_CLIENT_ID = "108826305543-hf38fdqbnrb744r6a48b18pssh9l6vdd.apps.googleusercontent.com";

export const supabaseConfig = {
  url: SUPABASE_URL,
  anonKey: SUPABASE_ANON_KEY,
  bucket: SUPABASE_BUCKET
};
