// The database types for the app and the edge functions: the generated types (database.types.ts, from
// `npm run gen:types`), with the text columns that have a CHECK (col in (...)) constraint narrowed to those values.
// Postgres knows them only as text; the CHECK guarantees nothing else is stored, so the narrowing is safe.
// tests/dbTypes.test.ts compares every list below with the last CHECK on that column in supabase/migrations.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';
import type { Database as Generated, Json } from './database.types.ts';
export type { Json };

export const CHECKED = {
  profiles: {
    role: ['admin', 'member'],
    max_difficulty: ['novice', 'easy', 'intermediate', 'advanced'],
  },
  places: { kind: ['restaurant', 'apres', 'dinner', 'house', 'other'] },
  polls: {
    kind: ['lunch_place', 'apres_place', 'dinner_place', 'lunch_time', 'apres_or_spa', 'ski_area', 'ski_time'],
  },
  drinks: { kind: ['beer_03', 'beer_05', 'jager', 'wine', 'shot', 'gluhwein'] },
  nav_overrides: { op: ['add_edge', 'block_edge', 'set_attr', 'note'] },
  lift_status: { kind: ['lift', 'piste'] },
  chat_messages: { role: ['user', 'assistant'] },
  soipen_lines: { kind: ['group', 'person'] },
  soipie_actions: {
    kind: ['poll', 'vote', 'reminder', 'ping', 'drink', 'place'],
    status: ['pending', 'running', 'done', 'cancelled', 'failed', 'expired'],
  },
  crazy88_tasks: { kind: ['solo', 'group'] },
  crazy88_submissions: { status: ['pending', 'approved', 'rejected'] },
} as const;

type Checked = typeof CHECKED;
type Tables = Generated['public']['Tables'];

/** The checked columns of one table, as unions of their allowed values. */
type Narrow<T extends keyof Tables> = T extends keyof Checked
  ? { [C in keyof Checked[T]]: Checked[T][C] extends readonly (infer V)[] ? V : never }
  : object;

/** Replaces the type of the checked columns, keeping which ones are optional (Insert, Update). */
type Patch<R, N> = { [K in keyof R]: K extends keyof N ? (undefined extends R[K] ? N[K] | undefined : N[K]) : R[K] };

type NarrowTable<T extends keyof Tables> = Omit<Tables[T], 'Row' | 'Insert' | 'Update'> & {
  Row: Patch<Tables[T]['Row'], Narrow<T>>;
  Insert: Patch<Tables[T]['Insert'], Narrow<T>>;
  Update: Patch<Tables[T]['Update'], Narrow<T>>;
};

export type Database = Omit<Generated, 'public'> & {
  public: Omit<Generated['public'], 'Tables'> & { Tables: { [T in keyof Tables]: NarrowTable<T> } };
};

/** A client for this project's database: the edge functions' adminClient() and userClient(). */
export type Db = SupabaseClient<Database>;

/** A row of a table, as the database returns it. */
export type Row<T extends keyof Tables> = Database['public']['Tables'][T]['Row'];

/**
 * For a jsonb column: a plain data object (no functions, dates or undefined-only values) as the Json type.
 * TypeScript cannot see that an interface is JSON-safe (it has no index signature), so this is the one place that says so.
 */
export const asJson = <T extends object>(value: T): NonNullable<Json> => value as unknown as NonNullable<Json>;
