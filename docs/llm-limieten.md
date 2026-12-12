# LLM-limieten (Soipie en Soipen-commentaar)

## Wat het gratis Gemini-plan beperkt (extern, niet in onze code)
- Per model gelden een aanvragen-per-minuut-, aanvragen-per-dag- en tokens-per-minuut-limiet. Gaat een model over de limiet, dan geeft Google `429`.
- De exacte getallen voor onze key zijn niet bekend. Ze staan in Google AI Studio onder Rate limits en wijzigen zonder aankondiging. Hier dus bewust geen getallen.
- Elk model heeft zijn eigen quota. Daarom probeert `complete()` bij een `429` het volgende model, en wel **alle** modellen die de key mag gebruiken: eerst Flash, dan Flash-Lite, dan Gemma (`gemma-*-it`, verreweg het ruimste gratis dagquotum).
- Op 2026-12-11 bleek het dagquotum van de Flash-modellen al na een handvol aanroepen op. Toen werden alleen de eerste 4 (allemaal Flash) geprobeerd en lag Soipie plat. Flash-Lite deed het nog wel.

## Wat onze code zelf begrenst
| Wat | Waarde | Waar |
|---|---|---|
| Soipie-berichten per persoon per dag | 25 | `soipie/index.ts` (`PER_USER_PER_DAY`) |
| Soipie-berichten voor de hele groep per dag | 150 | `soipie/index.ts` (`GROUP_PER_DAY`) |
| Lengte van een bericht | 1000 tekens | `soipie/index.ts` |
| Chatgeschiedenis meegestuurd | laatste 10 berichten | `soipie/index.ts` |
| Max. uitvoer Soipie-antwoord | 600 tokens (thinking uit, geen afkapping meer midden in een zin) | `soipie/index.ts` |
| Max. uitvoer Soipen-commentaar | 700 tokens | `soipen-comment/index.ts` |
| Soipen-commentaar via cron | elke 30 min, niet tussen 02:00 en 10:00 (Wenen) | migratie `soipen_job` en `soipen-comment/index.ts` |
| Soipen-commentaar minimaal tussen twee runs | 10 min (ook bij aanroep vanuit de app) | `soipen-comment/index.ts` (`MIN_INTERVAL_MS`) |
| Gemini-modellen per aanroep | race: gezondste model eerst; na 2,5 s zonder antwoord (of direct bij een fout) start het volgende erbij, max. 4 tegelijk, eerste antwoord wint | `_shared/llm.ts` (`HEDGE_MS`, `MAX_PARALLEL`) |
| Tijd per model / totaal | 10 s / 22 s | `_shared/llm.ts` (`CALL_TIMEOUT_MS`, `GEMINI_BUDGET_MS`) |
| Modelgezondheid | uit `llm_log` van de laatste 15 min (gedeeld door alle instanties): model dat net antwoordde voor deze functie eerst; `429` 10 min achteraan, `503`/timeout/leeg 3 min | `_shared/models.ts` (`cooldownsFromLog`, `provenModels`) |
| Volgorde Soipen-commentaar | omgekeerd (Gemma eerst), zodat de chat het beste quotum houdt | `soipen-comment/index.ts` (`prefer: 'cheap'`) |

## Wat er op 2026-12-12 misging
- Niet het quotum en niet onze berichtenlimiet: de nieuwste gratis modellen (`gemini-3.8/3.7-flash`) gaven `503 high demand` of bleven 12 s hangen. Ze werden één voor één geprobeerd met 12 s timeout, dus na 2-3 modellen was de 30 s op en kwam het offline-antwoord, terwijl `gemini-flash-lite-latest` in ~1 s antwoordde.
- Opgelost met de race en de modelgezondheid hierboven. Gratis gebruikers worden bij drukte door Google als eerste geweigerd; betaald (billing aan op de key) is de structurele oplossing.

## Belasting op de quota
- Cron: ongeveer 32 aanroepen per dag (16 uur actief, 2 per uur), plus aanroepen vanuit de app.
- Chat: maximaal 150 aanroepen per dag. Een volle Flash kost alleen een snelle `429`, daarna gaat het door naar Flash-Lite en Gemma.

## Als alles op is
- Soipie-chat: nooit meer een foutmelding. Soipie geeft een eerlijk antwoord zonder AI ("gratis AI van Google is even overbelast"), met het weer als de vraag daarover gaat (`_shared/offline.ts`). Dat bericht telt niet mee voor de daglimiet en komt niet in de chatgeschiedenis.
- Soipen-commentaar: valt terug op vaste zinnen uit `fallbackLines.ts`.
- Tweede provider: OpenRouter, maar alleen als `OPENROUTER_API_KEY` als secret staat. Op 2026-10-20 stond die niet.

## Hoeveel berichten zijn er nog? En de log
- Elke gebruiker ziet onder de chat hoeveel berichten er vandaag nog over zijn (per persoon en voor de groep). De functie `soipie` geeft dit terug met `{ action: 'status' }`, zonder AI-aanroep. De dag loopt op Weense tijd.
- Admins zien in Beheer onder "Soipie-log" het groepsverbruik en de laatste 100 AI-pogingen uit tabel `llm_log` (model, status, snelheid, `MAX_TOKENS` = afgekapt, fout). Alleen admins kunnen die tabel lezen (RLS).
