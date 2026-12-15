import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CHECKED } from '../../supabase/functions/_shared/db.ts';

const DIR = join(__dirname, '../../supabase/migrations');

/** Every `check (col in ('a', 'b'))` in the migrations, in order; a later one (a changed constraint) wins. */
function checksInMigrations(): Map<string, string[]> {
  const found = new Map<string, string[]>();
  const token =
    /(?:create|alter)\s+table\s+(?:if\s+not\s+exists\s+)?public\.(\w+)|check\s*\(\s*(\w+)\s+in\s*\(([^)]*)\)\s*\)/gi;
  for (const file of readdirSync(DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort()) {
    const sql = readFileSync(join(DIR, file), 'utf8').replace(/--.*$/gm, '');
    let table = '';
    for (const m of sql.matchAll(token)) {
      if (m[1]) table = m[1];
      else
        found.set(
          `${table}.${m[2]}`,
          [...m[3].matchAll(/'([^']*)'/g)].map((v) => v[1]),
        );
    }
  }
  return found;
}

describe('narrowed database types (supabase/functions/_shared/db.ts)', () => {
  const checks = checksInMigrations();

  for (const [table, cols] of Object.entries(CHECKED)) {
    for (const [col, values] of Object.entries(cols)) {
      it(`${table}.${col} lists exactly the values its CHECK allows`, () => {
        expect(checks.get(`${table}.${col}`), `no CHECK found for ${table}.${col}`).toBeDefined();
        expect([...(values as readonly string[])].sort()).toEqual([...checks.get(`${table}.${col}`)!].sort());
      });
    }
  }

  it('narrows every CHECK (col in ...) column, so none is left as plain string', () => {
    const narrowed = new Set(Object.entries(CHECKED).flatMap(([t, cols]) => Object.keys(cols).map((c) => `${t}.${c}`)));
    expect([...checks.keys()].filter((k) => !narrowed.has(k))).toEqual([]);
  });
});
