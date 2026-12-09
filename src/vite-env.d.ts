/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL?: string;
  readonly VITE_SUPABASE_ANON_KEY?: string;
  readonly VITE_REVENUECAT_IOS_API_KEY?: string;
  readonly VITE_REVENUECAT_ANDROID_API_KEY?: string;
  /** App Review account email. Password stays in Supabase, not in this build. */
  readonly VITE_REVIEW_DEMO_EMAIL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

