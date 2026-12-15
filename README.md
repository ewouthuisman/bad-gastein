# Bad Gastein 2027

Groeps-app (PWA) voor de wintersport van zondag 28 februari t/m zaterdag 6 maart 2027 in
Panorama Spa Lodges (Das Schiller), Kötschachtaler Straße 5, Bad Gastein.

Vijf tabs: **Kaart** (waar is iedereen, restaurants, après), **Berg** (navigatie over de pistes achter de knop
*Navigatie*, met *Start route* voor stap-voor-stap navigatie op volledig scherm; live liftstatus, weer, pistekaarten), **Soipie** (Soipen-meter en chat), **Huis** (alles over het huis)
en **Planning** (dagplanning met stemmen).

Ontwerp: [docs/superpowers/specs/2026-10-18-bad-gastein-pwa-design.md](docs/superpowers/specs/2026-10-18-bad-gastein-pwa-design.md)

## Voor de groep

1. Open de link die in de groepsapp gedeeld is.
2. **iPhone:** in Safari → deel-icoon → *Zet op beginscherm*. **Android:** Chrome-menu → *App installeren*.
3. Open de app vanaf je beginscherm, maak een account met de groepscode en zet meldingen aan
   (rondje rechtsboven → *Meldingen aanzetten*).

Je locatie wordt alleen gedeeld zolang de app open is (zo werken web-apps). Met *Waar ben je?* vraag je
iemand de app even te openen.

Soipie kan ook dingen voor je dóen: een stemming klaarzetten ("zet een stemming klaar voor avondeten morgen, iets met
kaasfondue"), stemmen of je stem wijzigen, een herinnering zetten (voor jezelf, iemand anders of iedereen), iemand een
*Waar ben je?* sturen, een drankje loggen of een plek toevoegen. Soipie laat eerst een kaart zien met wat het gaat doen;
pas na ✅ gebeurt het. Een kaart die je 30 minuten laat liggen verloopt.

## Voor admins

- **Huisinfo aanvullen:** Huis-tab → *Bewerken* bij een blok. Alles met `[PLACEHOLDER]` moet nog ingevuld worden.
  Zet de Booking-link in het blok *Boeking*; dan verschijnt de knop *Open in Booking*.
- **Besluiten:** in Planning bij een stemming op *Besluit* drukken. Iedereen krijgt een melding.
- **Pistenetwerk corrigeren:** rondje rechtsboven → *Beheer* → zoek een piste op nummer of naam en
  blokkeer hem, verander de kleur of zet er een notitie bij. Ontbrekende stukjes lopen/schaatsen voeg je
  toe met *Verbinding toevoegen*. Zie [docs/route-check.md](docs/route-check.md) voor routes die nu niet lukken.
- **Pistekaart:** plak in *Beheer* (rondje rechtsboven → Beheer → veld *Link naar officiële pistekaart (PDF)*) de PDF-link van de officiële winterkaart zodra Skigastein die publiceert (downloads: skigastein.com/en/press-portal/downloads). Het wordt een knop in de Berg-tab onder *Pistekaarten*. Geen codewijziging nodig.
- **Google-scores en recensies:** `GOOGLE_PLACES_API_KEY=… npx tsx scripts/fetch-google-places.ts` (Places API (New)) schrijft
  `public/data/place-ratings.json`; commit die. Google staat caching maar 30 dagen toe. De workflow `Refresh Google ratings` ververst alles automatisch elke 21 dagen (dagelijkse check, tot 10 mrt 2027); zet daarvoor het repo-secret `GOOGLE_PLACES_API_KEY` (Settings → Secrets → Actions). Handmatig starten kan via Actions → *Run workflow* (met *force*).
- **Loopafstanden vanaf het huis** (in *Plek voorstellen*): `pip install pyarrow shapely && python3 scripts/build-walk-distances.py`
  rekent over het echte wegen- en padennet (Overture Maps, gebaseerd op OpenStreetMap) en schrijft `public/data/walk-from-house.json`; commit die.
  Opnieuw draaien als `places.json` verandert. Plekken die iemand zelf toevoegt krijgen een schatting (hemelsbreed × 1,4, met `~`).
- **Gezondheid:** *Beheer* → *Gezondheid* toont de laatste healthcheck en de fouten die telefoons meldden (een tab
  die vastliep, met versie en toestel). *Nu controleren* draait de check meteen. Zie *Bewaking* hieronder.
- **Admin maken:** in de Supabase SQL-editor: `update profiles set role = 'admin' where display_name = 'Naam';`

## Ontwikkelen

Vereist Node 24 en Docker (voor de lokale Supabase).

```bash
npm install
npx supabase start
npx supabase db reset
npm run dev
```

- `.env.local` (niet in git): `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_VAPID_PUBLIC_KEY` — zie `.env.example`.
- `supabase/functions/.env` (niet in git): `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, `HOOK_SECRET`,
  optioneel `GEMINI_API_KEY`, `GEMINI_MODEL`, `OPENROUTER_API_KEY`, `OPENROUTER_MODEL`.
- Edge functions lokaal: `npx supabase functions serve --env-file supabase/functions/.env`
- Tests: `npx vitest run` (app) en `npx supabase test db` (database/RLS).
- Soipie als agent (`supabase/functions/_shared/actions.ts`): het model sluit een antwoord af met `[[actie:{...}]]`
  (een tekstmarkering, geen function calling, zodat het op elk model werkt, ook Gemma). De functie controleert dat tegen
  de database en de kaartplekken, bewaart het als kaart in `soipie_actions` en voert het pas uit na ✅
  (`_shared/actionRun.ts`), met de rechten van de gebruiker zelf (RLS). Herinneringen staan in `reminders`;
  pg_cron roept elke minuut `send-reminders` aan, maar alleen als er één klaarstaat.
- Pistenetwerk opnieuw bouwen: `npx tsx scripts/fetch-osm.ts` (alleen als je verse OSM-data wilt),
  `npx tsx scripts/build-ski-graph.ts`, daarna `npx tsx scripts/check-routes.ts` (rekent elke route plek → plek
  door zoals de app, en schrijft `docs/route-check.md`).
- Hoogtes: `build-ski-graph.ts` en `build-bus.ts` zetten bij elk punt, elke plek en elke halte de hoogte (`ele`), uit de
  openbare AWS-terreintegels (s3.amazonaws.com, geen sleutel). Alleen de hoogtes verversen: `npx tsx scripts/add-elevation.ts`.
  Looptijden tellen klimmen mee (4 km/u vlak, 300 m/u omhoog, 500 m/u omlaag), en zo weet de app welke dalstations
  echt in het dal liggen (Reichebenlift en Graukogel II beginnen halverwege de berg).
- Navigatie: lukt het niet over de piste alleen (ander dal, een plek in het dorp, een lift dicht met een weg eromheen),
  dan loopt de route door het dal of neemt de bus, hoe ver ook — maar altijd over open liften en pistes binnen je
  niveau. Kan het alleen via een dichte lift, dan zegt de app welke; alleen via een zwaardere piste, dan welk niveau.
  Een piste van minder dan 100 m is geen eigen stap: die hoort bij de piste ervoor of erna.
- *Start route* (`src/features/nav/NavScreen.tsx`, logica in `guidance.ts`): de kaart volgt je, met bovenaan de stap
  van nu en de volgende, onderaan resterende tijd, afstand en aankomsttijd. Ben je twee GPS-metingen achter elkaar
  meer dan 50 m van de route, dan rekent hij opnieuw vanaf je locatie (hooguit elke 15 s). Gesproken aanwijzingen
  (aan/uit onderaan) en het scherm blijft aan zolang de browser dat toelaat.
- Busdienstregeling vervangen: zet het PDF in `data/` (bijv. `data/linie-550-winter-2026-27.pdf`), draai `npx tsx scripts/build-bus.ts data/<bestand>.pdf` (vereist `pdftotext`, pakket `poppler-utils`) en commit het resultaat `public/data/bus.json`. Het wordt automatisch gedeployed; Soipie leest het na een push naar `main` binnen 6 uur van GitHub (geen nieuwe deploy van de functie nodig).
  Nu staat er Postbus lijn 550/553, dienstregeling vanaf 13-12-2026 (`data/linie-550-winter-2026-27.pdf`). De voetnoten
  (22 = alleen 19-12 t/m 26-02, 50/51 = zomer/winter, S/F = schooldag/schoolvrij, SA/SoF), de Salzburger schoolvakanties
  en de feestdagen staan bovenin `scripts/build-bus.ts`; pas die aan bij een nieuwe PDF (het script stopt bij een onbekende voetnoot).
  Let op: lijn 553 (pendel Dorfgastein) rijdt tijdens onze week niet meer. De haltecoördinaten komen uit `scripts/build-bus.ts`:
  haltes bij een liftstation nemen die positie over, de rest is bij benadering ertussen geplaatst, langs de weg
  (`public/data/walk-graph.json`, dus eerst die bouwen). Controleer ze.
- Looproutes over straten en paden: `pip install pyarrow shapely && python3 scripts/fetch-walk-network.py` haalt het wegennet
  van het dal uit Overture Maps (OSM-data, rechtstreeks van hun S3-bucket) naar `data/walk-segments.json`; daarna
  `npx tsx scripts/build-walk-graph.ts` voor `public/data/walk-graph.json`. Commit beide. Zonder dat bestand loopt de route hemelsbreed.

## Bewaking

- **Crashes:** elke tab heeft een eigen ErrorBoundary. Loopt er één vast, dan zie je "Er ging iets mis" met
  *Opnieuw laden* / *Opnieuw proberen*, en de andere tabs blijven werken. De fout gaat naar de tabel `client_errors`
  (net als `llm_log`, alleen admins lezen hem), net als fouten buiten React om (`window.onerror`, onafgevangen promises).
  Zonder bereik (in de lift) wacht de melding in de telefoon en gaat hij mee zodra er weer netwerk is.
- **Healthcheck:** de workflow *Healthcheck* (dagelijks 11:07 in Bad Gastein, tot 10 mrt 2027) houdt Supabase wakker
  (vervangt de oude keepalive) en roept de edge function `healthcheck` aan. Die controleert `private.settings`
  (dé stille valkuil hieronder), of alle pg_cron-taken draaien en niet falen, of functies de database-aanroepen niet
  weigeren (401/403 = hook secret klopt niet), of de liftstatus vers is en gastein.com nog te lezen valt, de
  VAPID-sleutels en of de admins meldingen aan hebben, of herinneringen blijven hangen, en stelt Soipie een echte testvraag.
  Is er iets mis, dan krijgen de admins een pushmelding én faalt de workflow (dan mailt GitHub). Uitslag staat in
  *Beheer → Gezondheid* en in de samenvatting van de workflow-run.
  Nodig: repo-secret `HOOK_SECRET` (dezelfde waarde als de function secret / `hook_secret` in `private.settings`).

## Deployen, CI en preview

Een push naar `main` deployt automatisch naar GitHub Pages, maar pas nadat *CI* slaagt.
Raakt de push `supabase/` (migraties, edge functions of `config.toml`), dan zet de workflow *Deploy Supabase* die ook live.
Daarvoor zijn de repo-secrets `SUPABASE_ACCESS_TOKEN` (supabase.com → Account → Access Tokens) en `SUPABASE_DB_PASSWORD`
(Project Settings → Database) nodig. Handmatig starten kan via Actions → *Deploy Supabase* → *Run workflow*.

**CI** (`.github/workflows/ci.yml`) draait bij elke pull request en vóór elke deploy naar productie: unit tests en build,
alle migraties op een verse lokale Supabase plus de RLS-tests (`supabase test db`), en een Deno-typecheck van alle edge
functions. Een migratie die niet schoon toepast, faalt dus hier en niet halverwege op het live project.
Tip: zet in GitHub → Settings → Branches een regel op `main` die de CI-checks verplicht, en werk via pull requests.

**Preview per PR** (`.github/workflows/preview.yml`): elke pull request krijgt een eigen URL op Vercel, met een
banner bovenin, en de link komt als reactie in de PR. Eenmalig instellen:
1. Vercel → *Add New → Project*, kies een leeg project (geen Git-koppeling nodig; de workflow bouwt zelf).
   Zet bij *Settings → Deployment Protection* de *Vercel Authentication* uit als ook anderen de preview moeten kunnen openen.
2. Repo-secrets `VERCEL_TOKEN` (vercel.com → Account Settings → Tokens), `VERCEL_ORG_ID` en `VERCEL_PROJECT_ID`
   (Project → Settings → General).
Zonder staging gebruikt de preview de **live** database (rode banner): handig voor schermwijzigingen, maar wat je er
doet ziet de groep. Supabase-branching vraagt een betaald plan; een tweede gratis project als staging kan wel:
3. Maak een tweede Supabase-project, doorloop daar de checklist hieronder (eigen `private.settings`, VAPID-sleutels en
   groepscode), en zet repo-variabelen `STAGING_SUPABASE_URL`, `STAGING_SUPABASE_ANON_KEY` (optioneel
   `STAGING_VAPID_PUBLIC_KEY`) en secret `STAGING_SUPABASE_DB_PASSWORD`. Raakt een PR `supabase/`, dan gaan migraties
   en functies eerst naar staging, en de preview praat met staging (oranje banner). Let op: een gratis project pauzeert
   na een week zonder gebruik; *Restore* in het Supabase-dashboard maakt het weer wakker.

## Online zetten (checklist — alleen nodig bij een nieuw Supabase-project; voor de huidige versie is dit al gedaan)

1. Supabase-project: alle migraties toepassen (eerst `npx supabase link --project-ref <ref>`, dan `npx supabase db push`).
2. In Supabase → Authentication → Sign In / Providers → Email: **Confirm email uit**.
3. Edge functions deployen (send-push, ping-user, notify-decision, vote-reminder, lift-status, soipen-comment, soipie, send-reminders, healthcheck);
   de interne functies (alle behalve ping-user en soipie) zonder JWT-check.
4. Edge function secrets: `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, `HOOK_SECRET`, `GEMINI_API_KEY`.
5. In de database `private.settings` vullen: `functions_url` = `https://<project>.supabase.co/functions/v1` en
   `hook_secret` = dezelfde waarde als `HOOK_SECRET`. Zonder deze twee gaan er stilletjes geen meldingen,
   herinneringen, liftstatus of Soipen-commentaar uit.
6. Groepscode instellen: `update app_config set value = '<code>' where key = 'group_code';` (of via Beheer).
7. GitHub: repo-variabelen `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_VAPID_PUBLIC_KEY`; Pages-bron = GitHub Actions;
   repo-secret `HOOK_SECRET` voor de dagelijkse healthcheck.
