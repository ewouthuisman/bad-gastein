import { readFileSync } from 'node:fs';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { ANNA, BRAM, Backend } from './backend.ts';
import { defaultTripDay } from '../src/lib/time.ts';
import { parseLiftStatus } from '../supabase/functions/lift-status/parse.ts';

/**
 * Fails when `target` is under the tab bar or under anything else: the tab bar must start below it, and a tap on its
 * middle must land on it. That is how pop-ups behind the menu on iPhone looked (PR #30).
 */
async function expectReachable(page: Page, target: Locator) {
  await target.scrollIntoViewIfNeeded();
  const box = (await target.boundingBox())!;
  const bar = (await page.getByRole('navigation', { name: 'Tabs' }).boundingBox())!;
  expect(box.y + box.height, 'ends above the tab bar').toBeLessThanOrEqual(bar.y + 0.5);
  const hit = await target.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return !!top && (el === top || el.contains(top));
  });
  expect(hit, 'nothing covers it').toBe(true);
}

/** The tab bar sits at the bottom of the screen and nothing scrolls it away. */
async function expectTabBarAtBottom(page: Page) {
  const bar = page.getByRole('navigation', { name: 'Tabs' });
  await expect(bar).toBeVisible();
  const box = (await bar.boundingBox())!;
  const height = page.viewportSize()!.height;
  expect(Math.abs(box.y + box.height - height)).toBeLessThanOrEqual(1);
}

function setup() {
  const day = defaultTripDay(new Date());
  const backend = new Backend([ANNA, BRAM], {
    polls: [{ id: 'p-area', day, kind: 'ski_area', decided_option_id: null }],
    poll_options: [
      {
        id: 'o-stubner',
        poll_id: 'p-area',
        label: 'Stubnerkogel',
        value: 'stubnerkogel',
        place_id: null,
        created_by: null,
        created_at: '2026-12-01T10:00:00Z',
      },
      {
        id: 'o-graukogel',
        poll_id: 'p-area',
        label: 'Graukogel',
        value: 'graukogel',
        place_id: null,
        created_by: null,
        created_at: '2026-12-01T10:00:01Z',
      },
    ],
    votes: [{ poll_id: 'p-area', user_id: BRAM.id, option_id: 'o-graukogel' }],
    crazy88_tasks: [
      { id: 1, title: 'Selfie op de top van de Stubnerkogel', points: 2, kind: 'solo', min_people: 1 },
      { id: 86, title: 'Deel met z’n tweeën een kaasfondue', points: 2, kind: 'group', min_people: 2 },
    ],
    app_config: [{ key: 'crazy88_review', value: 'manual' }],
    house_info: [{ section: 'algemeen', title: 'Algemeen', markdown: 'Sleutel ligt bij de buren.', sort: 1 }],
    // A day of gastein.com's lift and piste status, as the lift-status function stores it.
    lift_status: parseLiftStatus(readFileSync('tests/fixtures/gastein-piste-map.html', 'utf8')).map((i) => ({
      id: `${i.kind}:${i.id}`,
      name: i.name,
      kind: i.kind,
      is_open: i.isOpen,
      area: i.area,
      position: i.position,
      updated_at: new Date().toISOString(),
    })),
  });
  backend.soipieReply = (message) =>
    /bier/i.test(message)
      ? {
          reply: 'Komt eraan. Bevestig even.',
          action: { kind: 'drink', summary: 'Log 1 × Bier 0,5 voor Anna', payload: { drink: 'beer_05', count: 1 } },
        }
      : { reply: 'Geen idee, maar het is vast après-tijd.' };
  backend.runCard = (card, db, userId) => {
    db.table('drinks').push({
      id: `d-${Date.now()}`,
      user_id: userId,
      kind: 'beer_05',
      created_at: new Date().toISOString(),
    });
    return 'Gelogd. Proost!';
  };
  return backend;
}

/** A sideways finger swipe over `target` (negative dx: to the left, i.e. to the next item). */
async function swipe(target: Locator, dx: number) {
  await target.evaluate((el, dx) => {
    const r = el.getBoundingClientRect();
    const x = r.left + r.width / 2;
    const y = r.top + Math.min(r.height / 2, 200);
    // A plain event with touch lists: WebKit outside a real phone has no Touch constructor. React only reads
    // touches and changedTouches.
    const touch = (cx: number) => ({ identifier: 1, target: el, clientX: cx, clientY: y });
    const fire = (type: string, cx: number) => {
      const e = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(e, 'touches', { value: type === 'touchend' ? [] : [touch(cx)] });
      Object.defineProperty(e, 'changedTouches', { value: [touch(cx)] });
      el.dispatchEvent(e);
    };
    fire('touchstart', x);
    for (let i = 1; i <= 5; i++) fire('touchmove', x + (dx * i) / 5);
    fire('touchend', x + dx);
  }, dx);
}

async function logIn(page: Page, backend: Backend) {
  await backend.attach(page);
  // The "put it on your home screen" banner has its own unit tests; it would only stand in front of the welcome.
  await page.addInitScript(() => localStorage.setItem('install-banner-dismissed', '1'));
  await page.goto('./#/login');
  await page.getByLabel('E-mail').fill(ANNA.email);
  await page.getByLabel('Wachtwoord').fill(ANNA.password);
  await page.getByRole('button', { name: 'Inloggen' }).click();
  await expect(page).toHaveURL(/#\/kaart/);
  // First start: a three-screen tour, then the welcome with location and notifications. All tappable.
  for (const name of ['Volgende', 'Volgende', 'Aan de slag']) {
    const next = page.getByRole('dialog', { name: 'Rondleiding' }).getByRole('button', { name });
    await expectReachable(page, next);
    await next.click();
  }
  const later = page.getByRole('button', { name: 'Later' });
  await expect(later).toBeVisible();
  await expectReachable(page, later);
  await later.click();
  await expect(later).toBeHidden();
}

test('a wrong password keeps you on the login page', async ({ page }) => {
  const backend = setup();
  await backend.attach(page);
  await page.goto('./#/login');
  await page.getByLabel('E-mail').fill(ANNA.email);
  await page.getByLabel('Wachtwoord').fill('fout');
  await page.getByRole('button', { name: 'Inloggen' }).click();
  await expect(page.getByText('Inloggen mislukt')).toBeVisible();
  await expect(page).toHaveURL(/#\/login/);
});

test('log in → map → vote → Soipie', async ({ page }) => {
  const backend = setup();
  await logIn(page, backend);

  await test.step('map', async () => {
    await expectTabBarAtBottom(page);
    await expect(page.getByRole('button', { name: 'Restaurants' })).toBeVisible();
    // The map fills the tab. maplibre-gl.css, loaded with the map's chunk, once overrode its position and left it
    // 0px high. Without WebGL the tab shows a notice instead; nothing to measure then.
    const map = page.locator('.maplibregl-map, .map-fallback').first();
    await expect(map).toBeAttached();
    if (await map.evaluate((el) => el.classList.contains('maplibregl-map'))) {
      expect((await map.boundingBox())?.height ?? 0).toBeGreaterThan(300);
    }
  });

  await test.step('vote', async () => {
    await page
      .getByRole('navigation', { name: 'Tabs' })
      .getByRole('link', { name: /Planning/ })
      .click();
    await expect(page.getByRole('heading', { name: 'Planning', exact: true })).toBeVisible();
    await expectTabBarAtBottom(page);
    const stubner = page.getByRole('button', { name: /^Stubnerkogel/ });
    await expectReachable(page, stubner);
    await stubner.click();
    await expect(stubner).toHaveClass(/primary/);
    expect(backend.db.table('votes').find((v) => v.user_id === ANNA.id)?.option_id).toBe('o-stubner');

    // A pop-up ends above the tab bar, its buttons tappable (PR #30).
    await page.getByRole('button', { name: 'Optie voorstellen' }).click();
    const dialog = page.getByRole('dialog', { name: 'Optie voorstellen' });
    await expect(dialog).toBeVisible();
    await expectReachable(page, dialog);
    for (const button of await dialog.getByRole('button').all()) await expectReachable(page, button);
    await page.keyboard.press('Escape');

    // Swiping walks through the days: to the left the next day, to the right back.
    const days = page.getByRole('tablist', { name: 'Dagen' }).getByRole('tab');
    const chosen = () => days.evaluateAll((els) => els.findIndex((e) => e.getAttribute('aria-selected') === 'true'));
    const at = await chosen();
    const step = at === (await days.count()) - 1 ? -1 : 1;
    await swipe(page.locator('.swipe-pane'), step === 1 ? -150 : 150);
    await expect.poll(chosen).toBe(at + step);
    await swipe(page.locator('.swipe-pane'), step === 1 ? 150 : -150);
    await expect.poll(chosen).toBe(at);
  });

  await test.step('Berg: lift table', async () => {
    await page.getByRole('navigation', { name: 'Tabs' }).getByRole('link', { name: /Berg/ }).click();
    await expect(page.getByRole('heading', { name: 'Berg', exact: true })).toBeVisible();
    // A lift opens into the descents from its top, piste signs and all; the arrow on a piste leads to its route.
    const lift = page.getByRole('button', { name: 'Stubnerkogelbahn II', exact: true });
    await expectReachable(page, lift);
    await lift.click();
    const descent = page.getByRole('table', { name: /^Afdaling naar/ }).first();
    await expect(descent.getByRole('img', { name: /^Piste B19/ }).first()).toBeVisible();
    const go = descent.getByRole('button', { name: /^Route naar piste/ }).first();
    await expectReachable(page, go);
    await go.click();
    const chooser = page.getByRole('dialog', { name: /^Piste B19/ });
    await expect(chooser).toBeVisible();
    await expectReachable(page, chooser.getByRole('button', { name: /Berg/ }));
    await chooser.getByRole('button', { name: 'Sluiten' }).click();
    // A tap on a descent shows the whole way down on a map.
    await descent.getByText('Totaal').click();
    const shown = page.getByRole('dialog', { name: /^Stubnerkogelbahn II → / });
    await expect(shown.locator('.maplibregl-canvas, .map-fallback')).toBeVisible();
    await expectReachable(page, shown.getByRole('button', { name: 'Sluiten' }));
    await shown.getByRole('button', { name: 'Sluiten' }).click();
  });

  await test.step('Soipie', async () => {
    await page
      .getByRole('navigation', { name: 'Tabs' })
      .getByRole('link', { name: /Soipie/ })
      .click();
    await expect(page.getByRole('heading', { name: 'Soipie', exact: true })).toBeVisible();
    const input = page.getByLabel('Bericht aan Soipie');
    await input.fill('Log een bier voor me');
    const send = page.getByRole('button', { name: 'Verstuur' });
    await expectReachable(page, send);
    await send.click();
    await expect(page.getByText('Komt eraan. Bevestig even.')).toBeVisible();
    const card = page.getByRole('group', { name: 'Voorstel van Soipie' });
    await expect(card).toContainText('Log 1 × Bier 0,5 voor Anna');
    const confirm = card.getByRole('button').first();
    await expectReachable(page, confirm);
    await confirm.click();
    await expect(card).toContainText('Gelogd. Proost!');
    expect(backend.db.table('drinks').filter((d) => d.user_id === ANNA.id)).toHaveLength(1);

    // The house lives under Soipie now, folded away.
    await page.getByText('🏠 Het huis').click();
    await expect(page.getByText('Sleutel ligt bij de buren.')).toBeVisible();
    await expectTabBarAtBottom(page);
  });

  await test.step('Crazy 88', async () => {
    const tabs = page.getByRole('navigation', { name: 'Tabs' });
    await tabs.getByRole('link', { name: /Crazy 88/ }).click();
    await expect(page.getByRole('heading', { name: 'Crazy 88', exact: true })).toBeVisible();
    await page.getByRole('button', { name: /kaasfondue/ }).click();
    const sheet = page.getByRole('dialog', { name: 'Opdracht 86' });
    await expect(sheet).toBeVisible();
    await sheet.locator('input[type=file]').setInputFiles({
      name: 'fondue.png',
      mimeType: 'image/png',
      buffer: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
        'base64',
      ),
    });
    // A group task needs two people: Anna alone is not enough.
    await expect(sheet.getByRole('button', { name: 'Nog 1 mensen kiezen' })).toBeDisabled();
    await sheet.getByRole('button', { name: 'Bram' }).click();
    const send = sheet.getByRole('button', { name: 'Inleveren' });
    await expectReachable(page, send);
    await send.click();
    await expect(sheet.getByText('Je inzending wacht op beoordeling.')).toBeVisible();
    const sub = backend.db.table('crazy88_submissions')[0];
    expect(sub.task_id).toBe(86);
    expect(backend.photos.has(String(sub.photo_path))).toBe(true);
    expect(
      backend.db
        .table('crazy88_participants')
        .map((p) => p.user_id)
        .sort(),
    ).toEqual([ANNA.id, BRAM.id]);

    // An admin approves; back on the tab, both have the points.
    sub.status = 'approved';
    await page.getByRole('button', { name: 'Sluiten' }).click();
    await tabs.getByRole('link', { name: /Planning/ }).click();
    await tabs.getByRole('link', { name: /Crazy 88/ }).click();
    await expect(page.getByRole('tab', { name: 'Opdrachten' })).toHaveAttribute('aria-selected', 'true');
    // A swipe to the left goes from Opdrachten to Klassement (and back to the right).
    await swipe(page.locator('.swipe-pane'), -150);
    await expect(page.getByRole('tab', { name: 'Klassement' })).toHaveAttribute('aria-selected', 'true');
    await swipe(page.locator('.swipe-pane'), 150);
    await expect(page.getByRole('tab', { name: 'Opdrachten' })).toHaveAttribute('aria-selected', 'true');
    await page.getByRole('tab', { name: 'Klassement' }).click();
    const ranking = page.locator('.c88-ranking');
    await expect(ranking.locator('li')).toHaveCount(2);
    await expect(ranking.locator('li.me')).toContainText('Anna');
    await expect(ranking.locator('li.me')).toContainText('2');
    await expect(page.getByRole('img', { name: /Foto bij Deel/ })).toBeVisible();
    await expectTabBarAtBottom(page);
  });
});

test('without signal, a photo and a drink wait on the phone and go out when the signal is back', async ({
  page,
  context,
}) => {
  const backend = setup();
  await logIn(page, backend);
  const tabs = page.getByRole('navigation', { name: 'Tabs' });

  // Both tabs opened once with signal: in the app the service worker has them, here (no service worker) they must load.
  await tabs.getByRole('link', { name: /Soipie/ }).click();
  await expect(page.getByRole('button', { name: /Bier 0,3/ })).toBeVisible();
  await tabs.getByRole('link', { name: /Crazy 88/ }).click();
  await expect(page.getByRole('button', { name: /Selfie op de top/ })).toBeVisible();

  await context.setOffline(true);
  await test.step('Crazy 88 photo, in the lift', async () => {
    await page.getByRole('button', { name: /Selfie op de top/ }).click();
    const sheet = page.getByRole('dialog', { name: 'Opdracht 1' });
    await sheet.locator('input[type=file]').setInputFiles({
      name: 'top.png',
      mimeType: 'image/png',
      buffer: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
        'base64',
      ),
    });
    await sheet.getByRole('button', { name: 'Inleveren' }).click();
    await expect(sheet.getByText('Je foto staat klaar en gaat vanzelf mee zodra je weer bereik hebt.')).toBeVisible();
    await page.getByRole('button', { name: 'Sluiten' }).click();
    await expect(page.getByRole('button', { name: /Selfie op de top/ })).toContainText('📶');
  });

  await test.step('a drink', async () => {
    await tabs.getByRole('link', { name: /Soipie/ }).click();
    await page.getByRole('button', { name: /Bier 0,3/ }).click();
    await expect(page.getByText('Bier 0,3 gelogd; gaat mee zodra je bereik hebt. Proost!')).toBeVisible();
  });
  expect(backend.db.table('drinks')).toHaveLength(0);
  expect(backend.db.table('crazy88_submissions')).toHaveLength(0);

  await test.step('signal again', async () => {
    await context.setOffline(false);
    await expect.poll(() => backend.db.table('drinks').length).toBe(1);
    await expect.poll(() => backend.db.table('crazy88_submissions').length).toBe(1);
    expect(backend.db.table('drinks')[0]).toMatchObject({ user_id: ANNA.id, kind: 'beer_03' });
    const sub = backend.db.table('crazy88_submissions')[0];
    expect(sub.task_id).toBe(1);
    expect(backend.photos.has(String(sub.photo_path))).toBe(true);
    await tabs.getByRole('link', { name: /Crazy 88/ }).click();
    await expect(page.getByRole('button', { name: /Selfie op de top/ })).toContainText('⏳');
  });
});
