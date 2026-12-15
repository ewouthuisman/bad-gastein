import { createClient } from '@supabase/supabase-js';
import type { Database } from '../../supabase/functions/_shared/db.ts';

const url = import.meta.env.VITE_SUPABASE_URL || 'http://127.0.0.1:54321';
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY || 'missing-anon-key';

export const supabase = createClient<Database>(url, anonKey, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
});

let channelSeq = 0;
/** supabase.channel() reuses channels by name; every hook instance needs its own. */
export const uniqueChannel = (name: string) => supabase.channel(`${name}-${++channelSeq}`);
