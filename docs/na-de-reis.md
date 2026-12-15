# Na de reis

Wat er met de gegevens gebeurt tijdens en na de wintersport (28 februari t/m 6 maart 2027), en het draaiboek voor
de admin daarna. Kort: eerst alles stilzetten, dan het album en een backup maken, dan pas wissen.

## Wat er al vanzelf gebeurt

Elke nacht om 02:23 UTC (`purge-old-data`, migratie `20261217000001_retention.sql`) wist de database:

| Wat                                                     | Bewaard  | Waarom zo kort                                           |
| ------------------------------------------------------- | -------- | -------------------------------------------------------- |
| Locaties (`locations`)                                  | 2 dagen  | De kaart verbergt een positie al na 12 uur.              |
| *Waar ben je?*-verzoeken (`pings`)                      | 7 dagen  | Alleen de wachttijd van 5 minuten kijkt ernaar.          |
| LLM-log, foutmeldingen, healthchecks                    | 30 dagen | Alleen om problemen uit te zoeken.                       |

Daarnaast maakt de workflow *Backup database* elke nacht tot eind maart een versleutelde kopie van de database
(zie [Backup](#backup)). Chats, Soipie-kaarten, herinneringen en bar-bezoeken blijven tijdens de reis staan: die
zijn nodig voor de app. Die gaan in stap 4 weg.

## Draaiboek

Doe dit op zondag 7 maart of in de week erna. Stap 1 tot en met 3 kunnen in één keer; laat tussen 3 en 4 de groep
even weten dat het album er is.

### 1. Alles stilzetten

In Supabase → SQL Editor:

```sql
select * from private.stop_trip_jobs();
```

Dat haalt alle geplande taken weg (stemherinnering, liftstatus, Soipen-commentaar, herinneringen, de dagelijkse
healthcheck) en laat alleen de nachtelijke bewaartermijn staan. Het geeft de namen terug van wat het stopte.

Zet daarna in GitHub (Actions → workflow → ⋯ → *Disable workflow*) uit:

- **Healthcheck**: hij faalt anders elke dag, omdat er geen nieuwe check meer komt, en mailt je daarover.
- **Refresh Google ratings**: stopt op 10 maart vanzelf, maar uitzetten kan meteen.
- **Backup database**: pas ná stap 3.

Zonder de healthcheck houdt niets het gratis Supabase-project nog wakker; na een week zonder verkeer pauzeert
Supabase het. Dat is prima: de app is dan dicht, de gegevens blijven staan. Kijk in het dashboard hoe lang je een
gepauzeerd project nog kunt herstellen.

### 2. Het Crazy 88-album

Met de service-role-sleutel (Supabase → Project Settings → API; **nooit committen**):

```bash
SUPABASE_URL=https://<project>.supabase.co SUPABASE_SERVICE_ROLE_KEY=… npx tsx scripts/export-crazy88-album.ts
```

Dat zet elke goedgekeurde foto in `album/` (git negeert die map), met een naam als
`012 Selfie op de top - Anna, Bram.jpg`, plus `index.html` met de eindstand en alle foto's met hun opdracht.
Open `index.html` om te kijken, pak de map in (`zip -r crazy88.zip album`) en deel hem via een gedeelde map
(Google Drive, iCloud), **niet** via deze repository: die is openbaar.

### 3. Backup

1. Actions → *Backup database* → *Run workflow*. Wacht tot hij klaar is en download het artifact.
2. Controleer dat hij opengaat, met het wachtwoord uit `BACKUP_PASSPHRASE`:

   ```bash
   gpg --decrypt backup.tar.gz.gpg | tar tz
   ```

   Je moet `roles.sql`, `schema.sql` en `data.sql` zien.
3. Foto's zitten niet in de database. Maak een volledige kopie van de bucket, ook afgekeurde en nog niet beoordeelde foto's:

   ```bash
   SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… npx tsx scripts/export-crazy88-album.ts --all --out backup-fotos
   ```

Bewaar het artifact en de fotomap samen op een versleutelde schijf of in je wachtwoordkluis-opslag. Het artifact
verdwijnt na 90 dagen van GitHub.

### 4. Wissen

Pas als stap 2 en 3 gelukt zijn. In de SQL Editor:

```sql
select * from private.wipe_trip_data();
```

Dat wist, en meldt per tabel hoeveel rijen:

- `locations`, `bar_visits`, `pings`: waar iedereen was;
- `chat_messages`, `soipie_actions`, `reminders`: wat er tegen Soipie gezegd is en wat hij klaarzette;
- `push_subscriptions`: de meldingsadressen van alle telefoons;
- `llm_log`, `client_errors`, `health_checks`: alles wat voor het debuggen bewaard werd.

De eindstand blijft: profielen, Crazy 88 (opdrachten, inzendingen, foto's), drankjes, stemmingen, plekken en de huisinfo.

### 5. Later

- Wil niemand de app meer openen, verwijder dan het hele project (Supabase → Project Settings → General →
  *Delete project*): dat neemt ook de accounts (e-mailadressen) en de foto's mee. Doe hetzelfde met het
  staging-project `bad-gastein-staging`, dat eigen testaccounts heeft.
- Een gepauzeerd gratis project kun je ook laten staan zolang Supabase dat toestaat; de backup uit stap 3 is dan
  de weg terug.

## Backup

De workflow `.github/workflows/backup.yml` maakt met de Supabase CLI een dump van rollen, schema en data, pakt die
in en versleutelt hem met AES-256 (`gpg --symmetric`). Hij heeft drie repo-secrets nodig: `SUPABASE_ACCESS_TOKEN`
en `SUPABASE_DB_PASSWORD` (dezelfde als *Deploy Supabase*) en **`BACKUP_PASSPHRASE`**: een lang, willekeurig
wachtwoord dat je ook in je wachtwoordkluis zet. Zonder dat wachtwoord is de backup waardeloos, en zonder dat
secret faalt de workflow zonder iets te uploaden: deze repository is openbaar, dus iedereen met een GitHub-account
kan zijn artifacts downloaden.

Terugzetten in een leeg project:

```bash
gpg --decrypt backup.tar.gz.gpg | tar xz
psql "<connection string van het nieuwe project>" -f roles.sql -f schema.sql -f data.sql
```

Het gratis Supabase-plan heeft geen point-in-time restore; dit is dus ook de weg terug na een verkeerde migratie of
een per ongeluk gewiste tabel tijdens de reis.
