# Bad Gastein 2027

Groeps-app (PWA) voor de wintersport van zondag 28 februari t/m zaterdag 6 maart 2027 in
Panorama Spa Lodges (Das Schiller), Kötschachtaler Straße 5, Bad Gastein.

Vijf tabs: **Kaart** (waar is iedereen, restaurants, après), **Berg** (navigatie over de pistes achter de knop
*Navigatie*, met *Start route* voor stap-voor-stap navigatie op volledig scherm; een tabel met alle liften en de
langste afdaling die vanaf elke lift nu open is (tik op een afdaling en hij licht op een kaart op), live status, weer, pistekaarten), **Soipie** (Soipen-meter, chat en
onderaan, ingeklapt, alles over het huis; Soipie weet dat ook), **Crazy 88** (fotospel met klassement)
en **Planning** (dagplanning met stemmen).

Ontwerp: [docs/superpowers/specs/2026-10-18-bad-gastein-pwa-design.md](docs/superpowers/specs/2026-10-18-bad-gastein-pwa-design.md)

## Voor de groep

1. Open de link die in de groepsapp gedeeld is.
2. **iPhone:** in Safari → deel-icoon → *Zet op beginscherm*. **Android:** Chrome-menu → *App installeren*.
3. Open de app vanaf je beginscherm, maak een account met de groepscode en zet meldingen aan
   (rondje rechtsboven → *Meldingen aanzetten*).

Je locatie wordt alleen gedeeld zolang de app open is (zo werken web-apps). Met *Waar ben je?* vraag je
iemand de app even te openen.

**Geen bereik?** Een Crazy 88-foto, een drankje of een stem gaat gewoon: hij wacht op je telefoon en gaat vanzelf mee
zodra je weer bereik hebt (📶 bij de opdracht, "gaat mee zodra je bereik hebt" bij een drankje). Dat gebeurt als de
app open is; open hem dus even als je weer signaal hebt. Lukt het daarna toch niet (de stemming was intussen besloten,
iemand anders had de opdracht al), dan zie je dat onderin.

**Crazy 88:** 88 opdrachten, solo (🙋) of in een groep (👥, met een minimum aantal mensen). Tik een opdracht aan, maak
of kies een foto en lever in; bij een groepsopdracht vink je aan wie er meededen. Iedereen op een goedgekeurde foto krijgt
de punten, één keer per opdracht. Onder *Klassement* staan de stand en de laatste foto's (veeg naar links of rechts om
tussen *Opdrachten* en *Klassement* te wisselen; het knopje rechts kiest tussen *Alles* en *Nog te doen*). In *Planning*
veeg je zo naar de vorige of volgende dag. Je krijgt een melding als je
foto is goedgekeurd. Foto's worden verkleind (max. 1600 px, zonder GPS-gegevens) en zijn alleen voor de groep te zien.

Soipie kan ook dingen voor je dóen: een stemming klaarzetten ("zet een stemming klaar voor avondeten morgen, iets met
kaasfondue"), stemmen of je stem wijzigen, een herinnering zetten (voor jezelf, iemand anders of iedereen), iemand een
*Waar ben je?* sturen, een drankje loggen of een plek toevoegen. Soipie laat eerst een kaart zien met wat het gaat doen;
pas na ✅ gebeurt het. Een kaart die je 30 minuten laat liggen verloopt.

## Voor admins

- **Huisinfo aanvullen:** Soipie-tab → onderaan *Het huis* openklappen → *Bewerken* bij een blok. Alles met `[PLACEHOLDER]` moet nog ingevuld worden.
  Zet de Booking-link in het blok *Boeking*; dan verschijnt de knop *Open in Booking*.
- **Crazy 88 beoordelen:** Crazy 88-tab → de balk *Beoordelen* onder *Opdrachten / Klassement* (alleen voor admins). Daar kies je ook hoe er beoordeeld wordt:
  *AI* (standaard: Gemini bekijkt de foto; is hij zeker van zijn zaak, dan keurt hij zelf goed of af (afkeuren alleen als
  hij héél zeker is), anders komt de foto bij jullie terecht met de uitleg van de AI erbij, met een melding). Wat de AI
  zelf besliste staat onder *Beoordelen* → *Door de AI beslist*; daar draai je het terug als hij het mis had, *Handmatig* (een admin keurt elke
  foto goed of af; admins krijgen een melding bij elke nieuwe foto) of *Vertrouwen* (telt meteen, jullie keuren achteraf af wat niet klopt).
  Wisselen kan op elk moment. Opdrachten (titel, punten, minimum aantal mensen) pas je aan via *Bewerken* in een opdracht.
  Zonder `GEMINI_API_KEY` (of als Gemini niet antwoordt) komt elke foto gewoon bij de admins terecht.
  De AI-check draait in de edge function `crazy88` (database-trigger, net als de besluit-meldingen) en gebruikt
  `GEMINI_API_KEY`; optioneel kies je met `CRAZY88_MODEL` een ander model. Zijn pogingen staan in het LLM-log onder `crazy88`.
- **Besluiten:** in Planning bij een stemming op *Besluit* drukken. Iedereen krijgt een melding.
- **Pistenetwerk corrigeren:** rondje rechtsboven → *Beheer* → zoek een piste op nummer of naam en
  blokkeer hem, verander de kleur of zet er een notitie bij. Ontbrekende stukjes lopen/schaatsen voeg je
  toe met *Verbinding toevoegen*. Zie [docs/route-check.md](docs/route-check.md) voor routes die nu niet lukken.
- **Pistekaart:** plak in *Beheer* (rondje rechtsboven → Beheer → veld *Link naar officiële pistekaart (PDF)*) de PDF-link van de officiële winterkaart zodra Skigastein die publiceert (downloads: skigastein.com/en/press-portal/downloads). Het wordt een knop in de Berg-tab onder *Pistekaarten*. Geen codewijziging nodig.
- **Google-scores en recensies:** `GOOGLE_PLACES_API_KEY=… npx tsx scripts/fetch-google-places.ts` (Places API (New)) schrijft
  `public/data/place-ratings.json`; commit die. Google staat caching maar 30 dagen toe. De workflow `Refresh Google ratings` ververst alles automatisch elke 21 dagen (dagelijkse check, tot 10 mrt 2027); zet daarvoor het repo-secret `GOOGLE_PLACES_API_KEY` (Settings → Secrets → Actions), en `RATINGS_DEPLOY_KEY` om te mogen pushen (zie *Deployen, CI en preview*). Handmatig starten kan via Actions → *Run workflow* (met *force*).
- **Loopafstanden vanaf het huis** (in *Plek voorstellen*): `pip install pyarrow shapely && python3 scripts/build-walk-distances.py`
  rekent over het echte wegen- en padennet (Overture Maps, gebaseerd op OpenStreetMap) en schrijft `public/data/walk-from-house.json`; commit die.
  Opnieuw draaien als `places.json` verandert. Plekken die iemand zelf toevoegt krijgen een schatting (hemelsbreed × 1,4, met `~`).
- **Gezondheid:** *Beheer* → *Gezondheid* toont de laatste healthcheck en de fouten die telefoons meldden (een tab
  die vastliep, met versie en toestel). *Nu controleren* draait de check meteen. Zie *Bewaking* hieronder.
- **Meldingen bij problemen** krijg je alleen als je als admin meldingen aan hebt staan op je telefoon.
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
- Tests en codekwaliteit (alles draait ook in CI):
  - `npm run lint` (ESLint) en `npm run format` (Prettier; `npm run format:check` controleert alleen). Je editor kan
    Prettier bij opslaan draaien. Eén commit heeft alles in één keer geformatteerd; `git config blame.ignoreRevsFile
    .git-blame-ignore-revs` laat `git blame` daaroverheen kijken (GitHub doet dat zelf).
  - `npm run typecheck` en `npx vitest run` (app, unit tests).
  - `npm run knip`: ongebruikte bestanden, exports en dependencies (`knip.json`). Faalt in CI, zodat nieuwe dode code
    meteen opvalt. Iets dat alleen een test gebruikt, telt als gebruikt.
  - Databasetypes: `supabase/functions/_shared/database.types.ts` is gegenereerd (`npm run gen:types`, vereist een
    draaiende lokale Supabase). Draai dat na elke migratie die een tabel of functie verandert en commit het resultaat;
    CI (`database`) faalt als het niet klopt met de migraties. App en edge functions gebruiken `_shared/db.ts`: dezelfde
    types, met de tekstkolommen die een `check (kolom in (...))` hebben vernauwd tot die waarden
    (`tests/lib/dbTypes.test.ts` houdt die lijst gelijk met de migraties). Een nieuwe check-kolom zet je daar ook in.
  - `npm run test:e2e` (Playwright, end-to-end): inloggen → kaart → stemmen → Soipie op een iPhone 13 (WebKit) en een
    Pixel 7 (Chromium), tegen een productie-build. Supabase wordt in de browser nagebootst (`e2e/backend.ts`, met
    dezelfde in-memory database als de Deno-tests), dus er is geen database, Docker of LLM nodig. Elke knop die de test
    aanraakt moet boven het tabmenu eindigen en echt aanklikbaar zijn, zodat pop-ups achter het menu (PR #30) opvallen.
    Eerst eenmalig `npx playwright install chromium webkit`; alleen Android: `npm run test:e2e -- --project=android`.
  - `npm run test:functions` (Deno, edge functions): soipie, send-reminders, lift-status en crazy88 tegen een in-memory
    Supabase (`supabase/functions/_tests/fakeDb.ts`); Gemini, gastein.com en GitHub worden ook nagebootst. Vereist Deno 2.
  - `npx supabase test db` (database/RLS, pgTAP; vereist Docker).
- Edge functions beginnen allemaal met `serve()` uit `supabase/functions/_shared/http.ts`: preflight, `requireInternal`
  (hook secret) of `requireUser` (JWT), en `parseBody(req, { veld: field.uuid, ... })` die de body controleert en een
  400 met het foute veld geeft. Een bedoeld antwoord gooi je als `new HttpError(status, bericht)`; al het andere wordt
  een gelogde 500 in JSON.
- Offline wachtrij (`src/lib/outbox.ts`): Crazy 88-inzendingen, drankjes en stemmen gaan altijd via de outbox. Met
  bereik meteen, anders wachten ze in IndexedDB (foto's zijn Blobs) en gaan ze op volgorde mee bij `online`, bij
  terugkomen in de app en elke 30 s. Een drankje krijgt zijn id en tijd op de telefoon, een foto een vaste
  bestandsnaam, zodat een nieuwe poging nooit dubbel telt. Een weigering na het wachten wordt een melding
  (`OutboxNotices`); bij uitloggen gaat eerst weg wat kan, de rest wordt vergeten.
- Soipie als agent (`supabase/functions/_shared/actions.ts`): het model sluit een antwoord af met `[[actie:{...}]]`
  (een tekstmarkering, geen function calling, zodat het op elk model werkt, ook Gemma). De functie controleert dat tegen
  de database en de kaartplekken, bewaart het als kaart in `soipie_actions` en voert het pas uit na ✅
  (`_shared/actionRun.ts`), met de rechten van de gebruiker zelf (RLS). Herinneringen staan in `reminders`;
  pg_cron roept elke minuut `send-reminders` aan, maar alleen als er één klaarstaat.
- Liftentabel (Berg-tab, `src/features/berg/descents.ts`): per lift worden vanaf het bergstation alle afdalingen
  berekend over de pistegraaf (pistes bergaf en de korte verbindingen ertussen), de langste per eindpunt (een dalstation
  of het dal van een dorp). Pistes die in elkaar overlopen worden één afdaling met een regel per piste; een korte
  uitstap naar een andere piste of een naamloos stukje wordt bij de piste eromheen geteld. De live status komt er
  pas bij het tonen overheen. Personen per stoel/cabine komen uit OSM (`aerialway:occupancy`).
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
  Kompas (`src/features/nav/compass.ts`, 🧭 onderaan aan/uit): de pijl en de kaart draaien mee met waar de telefoon
  naar wijst, met een lichtbundel in die richting; kijk je meer dan 50° de verkeerde kant op (niet in een lift of bus),
  dan zegt een blauwe melding 'draai naar links/rechts' of 'draai je om'. Zonder kompas wijst de pijl de route op.
  Op de iPhone vraagt Safari eenmaal toestemming, bij het tikken op *Start route* (of op 🧭).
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
- `ski-graph.json` en `walk-graph.json` staan in een compact formaat (coördinaten als gehele getallen in 1e-5 graad,
  delta-gecodeerd, knooppunten per index): ongeveer de helft kleiner. Lees ze in scripts en tests altijd via
  `decodeSkiGraph` / `decodeWalkGraph` uit `src/features/nav/graphCodec.ts`, schrijf ze met `encodeSkiGraph` / `encodeWalkGraph`.
- Elke tab is een eigen JavaScript-chunk (`React.lazy`), en maplibre zit alleen in de chunk van de kaart. De service worker
  precachet ze allemaal, dus wisselen van tab werkt ook offline.

## Privacy, bewaartermijn en na de reis

Elke nacht wist de database locaties ouder dan 2 dagen, *Waar ben je?*-verzoeken ouder dan een week en het LLM-log,
de foutmeldingen en de healthchecks ouder dan 30 dagen. Na de reis: alles stilzetten, het Crazy 88-album exporteren,
een backup maken en dan locaties, chats, `llm_log` en `client_errors` wissen. Het draaiboek staat in
[docs/na-de-reis.md](docs/na-de-reis.md). De workflow *Backup database* maakt elke nacht (tot eind maart) een
versleutelde backup; daarvoor is het repo-secret `BACKUP_PASSPHRASE` nodig (zie dat document).

## Bewaking

- **Crashes:** elke tab heeft een eigen ErrorBoundary. Loopt er één vast, dan zie je "Er ging iets mis" met
  *Opnieuw laden* / *Opnieuw proberen*, en de andere tabs blijven werken. De fout gaat naar de tabel `client_errors`
  (net als `llm_log`, alleen admins lezen hem), net als fouten buiten React om (`window.onerror`, onafgevangen promises).
  Zonder bereik (in de lift) wacht de melding in de telefoon en gaat hij mee zodra er weer netwerk is.
- **Healthcheck:** elke dag om 11:07 (Bad Gastein) start pg_cron in Supabase de edge function `healthcheck`. Die
  controleert `private.settings` (dé stille valkuil hieronder), of alle pg_cron-taken draaien en niet falen, of functies
  de database-aanroepen niet weigeren (401/403 = hook secret klopt niet), of de liftstatus vers is en gastein.com nog te
  lezen valt, de VAPID-sleutels en of de admins meldingen aan hebben, of herinneringen blijven hangen, en stelt Soipie
  een echte testvraag. Is er iets mis, dan krijgen de admins een pushmelding. Uitslag in *Beheer → Gezondheid*.
  Een half uur later leest de workflow *Healthcheck* de uitslag (`health_latest()`: alleen goed/fout en de namen, geen
  details) en faalt bij een probleem, of als er al een dag geen check draaide (lege `private.settings`, gepauzeerde
  database, kapotte pg_cron); dan mailt GitHub je. Die workflow houdt ook productie en staging wakker (vervangt keepalive).
  Geen secrets nodig.

## Deployen, CI en preview

Een push naar `main` deployt automatisch naar GitHub Pages, maar pas nadat *CI* slaagt.
Raakt de push `supabase/` (migraties, edge functions of `config.toml`), dan zet de workflow *Deploy Supabase* die ook live.
Daarvoor zijn de repo-secrets `SUPABASE_ACCESS_TOKEN` (supabase.com → Account → Access Tokens) en `SUPABASE_DB_PASSWORD`
(Project Settings → Database) nodig. Handmatig starten kan via Actions → *Deploy Supabase* → *Run workflow*.

**CI** (`.github/workflows/ci.yml`) draait bij elke pull request en vóór elke deploy naar productie, in vijf jobs:
`lint` (ESLint, Prettier en knip), `app` (typecheck, unit tests en build), `e2e` (Playwright op iPhone en Android),
`database` (alle migraties op een verse lokale Supabase plus de RLS-tests, `supabase test db`, en of de gegenereerde
databasetypes kloppen) en `functions`
(Deno-typecheck van alle edge functions en de Deno-tests). Een migratie die niet schoon toepast, faalt dus hier en niet
halverwege op het live project.
Die vijf checks zijn verplicht op `main` (GitHub → Settings → Rules → Rulesets → *main: CI verplicht*): een pull request
kan pas mergen als ze slagen, en een commit komt alleen op `main` als hij ze al gehaald heeft. De workflow
*Refresh Google ratings* mag er als enige omheen: hij pusht zelf naar `main`, met een deploy key (deploy keys staan
op de bypass-lijst van de ruleset). Die key: `ssh-keygen -t ed25519 -N '' -f ratings-key`, de inhoud van
`ratings-key.pub` als deploy key met *Allow write access* (Settings → Deploy keys), de inhoud van `ratings-key` als
repo-secret `RATINGS_DEPLOY_KEY`; daarna beide bestanden weggooien. Voeg je een job aan CI toe, zet hem dan ook in die
ruleset.

**Preview per PR:** elke pull request krijgt een eigen URL op Vercel (project `bad-gastein-preview`); Vercel zet de
link zelf in de PR. Previews praten met een apart Supabase-project, **bad-gastein-staging**
(`faucyeujhgvimzpmvwok`), en tonen een oranje banner. `vercel.json` zet deploys van `main` op Vercel uit: productie
blijft GitHub Pages. Raakt een PR `supabase/`, dan zet de workflow *Preview* eerst de migraties en edge functions op
staging. Daarvoor is repo-secret `STAGING_SUPABASE_ACCESS_TOKEN` nodig: een Supabase access token dat bij het
staging-project mag (het bestaande `SUPABASE_ACCESS_TOKEN` mag alleen bij productie). Geen databasewachtwoord nodig.
Zonder dat token waarschuwt de workflow alleen, en houdt staging het schema dat het had.
- Staging heeft eigen accounts: registreer je in de preview opnieuw, met dezelfde groepscode als de echte app.
  Net als bij productie moet in staging *Authentication → Sign In / Providers → Email → Confirm email* uit staan.
- Staging leest zijn serverinstellingen (VAPID-sleutels, hook secret) uit `private.settings`, niet uit function secrets.
  Soipie werkt op staging alleen als je daar ook `GEMINI_API_KEY` in `private.settings` zet.
- Supabase-branching (een database per PR) vraagt een betaald plan; één gedeelde staging is het gratis alternatief.
  De laatst gedeployde PR bepaalt het schema op staging.

## Online zetten (checklist — alleen nodig bij een nieuw Supabase-project; voor de huidige versie is dit al gedaan)

1. Supabase-project: alle migraties toepassen (eerst `npx supabase link --project-ref <ref>`, dan `npx supabase db push`).
2. In Supabase → Authentication → Sign In / Providers → Email: **Confirm email uit**.
3. Edge functions deployen (send-push, ping-user, notify-decision, vote-reminder, lift-status, soipen-comment, soipie, send-reminders, healthcheck, crazy88);
   de interne functies (alle behalve ping-user en soipie) zonder JWT-check.
4. Edge function secrets: `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, `HOOK_SECRET`, `GEMINI_API_KEY`.
5. In de database `private.settings` vullen: `functions_url` = `https://<project>.supabase.co/functions/v1` en
   `hook_secret` = dezelfde waarde als `HOOK_SECRET`. Zonder deze twee gaan er stilletjes geen meldingen,
   herinneringen, liftstatus of Soipen-commentaar uit.
6. Groepscode instellen: `update app_config set value = '<code>' where key = 'group_code';` (of via Beheer).
7. GitHub: repo-variabelen `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_VAPID_PUBLIC_KEY`; Pages-bron = GitHub Actions;
   geen extra secrets nodig voor de healthcheck.
