// The daily healthcheck's verdicts. Pure functions over what the healthcheck function gathered, so they can be tested.

export type Level = 'ok' | 'warn' | 'fail';

export interface Check {
  name: string;
  level: Level;
  detail: string;
}

export interface JobInfo {
  name: string;
  active: boolean;
  last_status: string | null;
  last_run: string | null;
  failed_24h: number;
}

export interface Snapshot {
  functions_url: string | null;
  hook_secret: string | null;
  jobs: JobInfo[];
  http: { status: string; count: number }[];
}

/** The pg_cron jobs the app relies on (see the migrations). */
export const EXPECTED_JOBS = ['vote-reminder', 'lift-status', 'soipen-comment', 'send-reminders'];

const MIN = 60_000;

/** private.settings drives every database → edge function call; empty means nothing goes out, silently. */
export function checkSettings(s: Snapshot, supabaseUrl: string, envHookSecret: string | null): Check {
  const problems: string[] = [];
  const expectedUrl = `${supabaseUrl.replace(/\/$/, '')}/functions/v1`;
  if (!s.functions_url) problems.push('functions_url ontbreekt');
  else if (s.functions_url.replace(/\/$/, '') !== expectedUrl)
    problems.push(`functions_url is ${s.functions_url}, verwacht ${expectedUrl}`);
  if (!s.hook_secret) problems.push('hook_secret ontbreekt');
  else if (envHookSecret && envHookSecret !== s.hook_secret)
    problems.push('hook_secret wijkt af van de function secret HOOK_SECRET');
  return problems.length
    ? {
        name: 'Instellingen',
        level: 'fail',
        detail: `private.settings: ${problems.join('; ')}. Geen meldingen, herinneringen, liftstatus of Soipen-commentaar.`,
      }
    : { name: 'Instellingen', level: 'ok', detail: 'private.settings is ingevuld' };
}

/** Every scheduled job exists, is active, ran recently and did not fail. */
export function checkJobs(jobs: JobInfo[], now: Date): Check {
  const problems: string[] = [];
  for (const name of EXPECTED_JOBS) {
    const j = jobs.find((x) => x.name === name);
    if (!j) problems.push(`${name} bestaat niet`);
    else if (!j.active) problems.push(`${name} staat uit`);
    else if (!j.last_run || now.getTime() - Date.parse(j.last_run) > 60 * MIN)
      problems.push(`${name} draaide het afgelopen uur niet`);
    else if (j.failed_24h > 0) problems.push(`${name} faalde ${j.failed_24h}× in 24 uur (laatst: ${j.last_status})`);
  }
  return problems.length
    ? { name: 'Geplande taken', level: 'fail', detail: problems.join('; ') }
    : { name: 'Geplande taken', level: 'ok', detail: `${EXPECTED_JOBS.length} taken draaien` };
}

/**
 * How edge functions answered calls from the database. 401/403 means the hook secret does not match: then nothing works.
 * A timeout is normal for slow functions (pg_net stops waiting after 5 s, the function carries on).
 */
export function checkHttp(http: Snapshot['http']): Check {
  const count = (pred: (s: string) => boolean) =>
    http.filter((h) => pred(h.status)).reduce((t, h) => t + Number(h.count), 0);
  const denied = count((s) => s === '401' || s === '403');
  const missing = count((s) => s === '404');
  const server = count((s) => /^5/.test(s));
  const total = count(() => true);
  if (denied || missing) {
    return {
      name: 'Functie-aanroepen',
      level: 'fail',
      detail: `${denied}× geweigerd (401/403: hook_secret klopt niet), ${missing}× niet gevonden (404: functie niet gedeployd), van ${total} in 6 uur`,
    };
  }
  if (server > 3)
    return {
      name: 'Functie-aanroepen',
      level: 'warn',
      detail: `${server}× een 5xx-fout van ${total} aanroepen in 6 uur`,
    };
  return { name: 'Functie-aanroepen', level: 'ok', detail: `${total} aanroepen in 6 uur zonder weigering` };
}

/**
 * The lift job runs every 15 minutes during lift hours until the trip ends. During lift hours the data must be fresh;
 * outside them it must be from today's run. `liveItems` is what parsing gastein.com gave right now (null: not tried).
 */
export function checkLifts(
  lastUpdate: string | null,
  inLiftHours: boolean,
  afterTrip: boolean,
  liveItems: number | null,
  liveError: string | null,
  now: Date,
): Check {
  const name = 'Liftstatus';
  if (afterTrip) return { name, level: 'ok', detail: 'na de reis, niet meer gecontroleerd' };
  if (liveError) return { name, level: 'fail', detail: `gastein.com uitlezen mislukt: ${liveError}` };
  if (liveItems === 0)
    return {
      name,
      level: 'fail',
      detail: 'gastein.com geeft geen liften meer: is de pagina veranderd? (lift-status/parse.ts)',
    };
  const age = lastUpdate ? now.getTime() - Date.parse(lastUpdate) : Infinity;
  const limit = inLiftHours ? 45 * MIN : 20 * 60 * MIN;
  if (age > limit) {
    const when = lastUpdate ? `${Math.round(age / MIN)} min geleden` : 'nooit';
    return { name, level: 'fail', detail: `laatst bijgewerkt ${when}` };
  }
  return {
    name,
    level: 'ok',
    detail: `${liveItems ?? '?'} liften/pistes op gastein.com, bijgewerkt ${Math.round(age / MIN)} min geleden`,
  };
}

/** Push needs VAPID keys, and the admins need a subscription, or this very alert never arrives. */
export function checkPush(
  vapidOk: boolean,
  vapidError: string | null,
  subscriptions: number,
  adminSubscriptions: number,
): Check {
  const name = 'Pushmeldingen';
  if (!vapidOk) return { name, level: 'fail', detail: `VAPID-sleutels: ${vapidError ?? 'ontbreken'}` };
  if (subscriptions === 0) return { name, level: 'warn', detail: 'nog niemand heeft meldingen aangezet' };
  if (adminSubscriptions === 0)
    return {
      name,
      level: 'warn',
      detail: `${subscriptions} apparaten, maar geen admin: deze waarschuwing komt nergens aan`,
    };
  return { name, level: 'ok', detail: `${subscriptions} apparaten, waarvan ${adminSubscriptions} van admins` };
}

/** A reminder still unsent 10 minutes after its time means send-reminders is not being called. */
export function checkReminders(stuck: number): Check {
  return stuck
    ? {
        name: 'Herinneringen',
        level: 'fail',
        detail: `${stuck} herinnering(en) blijven hangen: send-reminders wordt niet aangeroepen`,
      }
    : { name: 'Herinneringen', level: 'ok', detail: 'niets blijft hangen' };
}

/**
 * A live test question, plus how Soipie fared for the group in the last day. llm_log holds every model attempt of the
 * race, not every reply: failed attempts (429/503 from a busy free model) are normal while another model answers.
 * So only warn when attempts were made and not one of them worked.
 */
export function checkSoipie(
  live: { ok: boolean; ms: number; error?: string },
  recent: { ok: number; failed: number },
): Check {
  const name = 'Soipie';
  if (!live.ok) return { name, level: 'fail', detail: `testvraag mislukt: ${live.error ?? 'onbekend'}` };
  if (recent.ok === 0 && recent.failed >= 5) {
    return {
      name,
      level: 'warn',
      detail: `testvraag ok (${live.ms} ms), maar in 24 uur lukte geen enkele van ${recent.failed} pogingen voor de groep`,
    };
  }
  const total = recent.ok + recent.failed;
  return {
    name,
    level: 'ok',
    detail: `testvraag beantwoord in ${live.ms} ms${total ? ` · ${recent.ok} van ${total} modelpogingen in 24 uur gelukt` : ''}`,
  };
}

export function checkClientErrors(count: number, latest: string | null): Check {
  return count
    ? {
        name: 'App-fouten',
        level: 'warn',
        detail: `${count} fout(en) op telefoons in 24 uur${latest ? `, laatste: ${latest.slice(0, 120)}` : ''}`,
      }
    : { name: 'App-fouten', level: 'ok', detail: 'geen fouten gemeld in 24 uur' };
}

/** The push an admin gets when something is off; null when all is well. */
export function alertFor(checks: Check[]): { title: string; body: string } | null {
  const bad = checks.filter((c) => c.level !== 'ok');
  if (!bad.length) return null;
  const fails = bad.filter((c) => c.level === 'fail').length;
  return {
    title: fails ? `🚨 Healthcheck: ${fails} probleem${fails > 1 ? 'en' : ''}` : '⚠️ Healthcheck: let op',
    body: bad
      .map((c) => `${c.level === 'fail' ? '❌' : '⚠️'} ${c.name}: ${c.detail}`)
      .join('\n')
      .slice(0, 900),
  };
}
