# Hokejové MS 2027 — zdroj dat a cron (plán, 7. 12. 2026)

Cíl: veřejný hlavní tah. Rozpočet 0 €. Turnaj: **14.–30. 5. 2027, Düsseldorf a Mannheim**
(zahajovací zápas 13. 5. ve Veltins-Arena v Gelsenkirchenu). 16 týmů, dvě skupiny po 8.
Rozpis zápasů IIHF už zveřejnila (IIHF, NHL.com).

## Rozhodnutí k potvrzení
| Role | Zdroj | Poznámka |
| --- | --- | --- |
| Hlavní (výsledky a časy) | **TheSportsDB**, liga „Mens Ice Hockey World Championships“ (id 4976) | Zdarma, klíč `123`. U MS 2026 má všech kol včetně skóre a časů, stránka sezóny 2027 už existuje. Repo má adaptér a cron endpointy (`sync-fixtures`, `sync-results`). |
| Rozpis (jednorázově) | oficiální rozpis IIHF | Import rozpisu skupin z oficiálního zdroje, pokud TheSportsDB 2027 zatím nemá zápasy. Ověřit proti IIHF. |
| Záloha | API-Sports hockey, liga `111` | **Free plán nevrací sezónu 2026+ (jen 2022–2024)**, takže jako záloha jen s placeným plánem. Nezakládat. |
| Záloha 2 | ruční zadání výsledku adminem | Jen nouzově. Provozní model je automatický. |

## Cron
- Po přidání turnaje spustit `sync-fixtures` jednou denně a `sync-results` každých 10–15 min **jen 13.–31. 5. 2027**. Mimo turnaj vypnout, ať se nepálí kredity.
- Free TheSportsDB limit je 30 dotazů/min, jeden běh na turnaj je jednotky dotazů.
- Zařadit do semaforu (`compute_sync_health`) a do Telegram přehledu stejně jako NHL.
- Pozor: Netlify free (300 kreditů/měsíc) při špičce MS nestačí, viz rozhodnutí o tarifu.

## Rizika
- TheSportsDB je komunitní: výsledek může přijít se zpožděním nebo chybně. Mitigace: pravidlo shody dvou zdrojů (už přijatý směr v `docs/result-source-policy.md`) a alert na „zápas nedohrán 6 h po uzávěrce“ (už v semaforu).
- Nasazení turnaje až po ověření rozpisu proti IIHF a po zkoušce na MS 2026 (historická data).

## Další krok (po souhlasu)
1. Dry-run adaptéru proti sezóně 2026 (porovnat s oficiálními výsledky).
2. Seed turnaje `iihf-wc-2027` + týmy + rozpis.
3. Cron okno 13.–31. 5. + položka v semaforu.

## Sync výsledků (modul `server/lib/iihfResultSync.ts`, 7. 12. 2026)
- Funkce: `POST /.netlify/functions/sync-iihf-results` s hlavičkou `Authorization: Bearer <RESULT_SYNC_SECRET>`.
- **Výchozí je dry-run** (jen vrátí, co by zapsal). Zápis jen s tělem `{"apply": true}`.
- Stahuje `eventsseason.php?id=4976&s=2027`, páruje podle názvů týmů (aliasy Czech Republic/United States/Slovak Republic) a výhozu (±36 h).
- Zapisuje přes `applyMatchResult` (atomické přepočítání tipů). Nikdy nezapíše: remízu, nedohraný zápas, zápas dřív než 150 min po výhozu, ani přepis už uloženého výsledku (konflikt jen nahlásí).
- **Neověřeno proti živému feedu:** názvy polí (`strTimestamp`, `strStatus`, `intHomeScore`) vycházejí ze struktury TheSportsDB. Před aktivací udělat dry-run na sezóně 2026 / 2027 a porovnat s oficiálními výsledky.
- **Cron (cron-job.org):** POST na funkci s hlavičkou Authorization, každých 10–15 min jen 13.–31. 5. 2027. Dry-run nejdřív ručně.
- Do semaforu (`hockey_sync_state`, schéma `tipovacka_private`) se řádek přidá až při aktivaci turnaje; modul sám do privátního schématu nezapisuje.
