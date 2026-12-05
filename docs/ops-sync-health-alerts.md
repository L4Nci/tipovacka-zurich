# Semafor synchronizací a Telegram alerty

**Stav k 5. 12. 2026:** navrženo a otestováno lokálně, **nic není nasazeno ani
zapnuto**. Naváže na [cron readiness](cron-readiness-2026-11-10.md), bod 3
(serverový read-only freshness check). Admin dlaždice je záměrně až po redesignu;
tento blok je jen DB funkce a upozornění.

## Co to dělá

1. `public.get_admin_sync_health()` — jen pro platform admina (stejná brána jako
   `get_admin_operations_summary()`), vrací JSON se semaforem po jednotlivých zdrojích.
   Z něj později vznikne dlaždice v adminu.
2. `tipovacka_private.ops_alert_tick()` — každých 10 min spočítá stejný semafor a
   pošle Telegram jen při **změně** (nový problém, zhoršení, obnovení, připomínka
   po 6 h trvajícího kritického stavu). Jednou denně po 8:00 (Praha) pošle přehled.

Semafor se počítá **jen z časových razítek v DB** (`*_sync_state`, `matches`), nikdy
z toho, co cron o sobě tvrdí. Nezasahuje do bodování, zápasů, tipů ani sync kódu.

## Pravidla (hodnoty jsou v `compute_sync_health()`)

| Kontrola | Zelená | Oranžová | Červená |
| --- | --- | --- | --- |
| Fotbal/hokej (cron po 15 min) | poslední úspěch ≤ 30 min | ≤ 90 min | déle, nebo nikdy |
| MMA (podle vlastního `next_sync_at`) | zmeškáno ≤ 45 min | ≤ 6 h | déle |
| Zápas bez výsledku po uzávěrce (jen aktivní turnaje) | žádný | > 6 h | > 24 h |

`paused` (nehlásí se): sync vypnutý, turnaj není `active` (např. skrytá ELH), žádné
nedohrané zápasy, nebo `app_feature_flags.mma_enabled = false` pro MMA.
**Uspání MMA:** `update public.app_feature_flags set enabled=false where key='mma_enabled'`
(řádek zatím neexistuje; chybějící = zapnuto).

## Zapnutí po částech (každý krok zvlášť, po schválení)

1. Aplikovat `20261205190000_ops_sync_health.sql` (funkce, privátní tabulka, `pg_net`).
   Nic se neposílá a nic neběží.
2. V Telegramu vytvořit bota přes `@BotFather`, napsat mu zprávu a v prohlížeči
   otevřít `https://api.telegram.org/bot<TOKEN>/getUpdates` — v odpovědi je
   `chat.id`. Token nikam nesdílet. Do SQL editoru Supabase:
   ```sql
   select vault.create_secret('<TOKEN>', 'telegram_bot_token');
   select vault.create_secret('<CHAT_ID>', 'telegram_chat_id');
   select tipovacka_private.ops_alert_test();
   select status_code, content from net._http_response order by created desc limit 1;
   ```
   Očekává se zpráva v Telegramu a `status_code = 200`.
3. Teprve potom aplikovat `20261205190100_ops_alert_schedule.sql` (zapne `pg_cron`
   a plán každých 10 min).

**Vrácení:** `select cron.unschedule('ops-alert-tick'); select cron.unschedule('ops-cron-details-prune');`
Bez Vault tajemství je odesílání tichý no-op.

## Bezpečnost

- Token a chat id jsou jen v Supabase Vault, ne v repu ani v Netlify env.
- Pomocné funkce v `tipovacka_private` nemají `EXECUTE` pro `anon`/`authenticated`;
  jediná veřejná je admin RPC. Tabulka `ops_alert_state` je pod RLS bez politik.
- Zprávy obsahují jen názvy kontrol a počty, žádné osobní údaje.
- `telegram_send` nikdy nevyhodí výjimku, takže rozbitý kanál nerozbije cron job.
  Nedoručená zpráva zůstane „dlužná“ a odešle se při dalším ticku.

## Co to nepokrývá (záměrně, další malé kroky)

- **Výpadek samotné Supabase** — alert běží uvnitř DB. Doplněk: zapnutá upozornění
  v cron-job.org (e-mail při selhání jobu), případně bezplatný externí heartbeat.
- Vyčerpaný měsíční rozpočet MMA a denní MMA discovery (v cron readiness jako
  samostatné tlumené upozornění). Vyčerpaný rozpočet se zatím projeví jen jako zpoždění.
- Admin dlaždice (až po redesignu), dlaždice jen zavolá `get_admin_sync_health()`.

## Ověření

- `supabase/tests/ops_sync_health.sql` (rollback-only): prahy, pauzy, MMA přepínač,
  stavový automat (nový problém, připomínka, bez duplicit, obnovení), digest, oprávnění
  a odmítnutí ne-admina.
- Spuštěno lokálně v čistém Postgresu (PGlite) proti zjednodušenému schématu, s i bez
  Vault tajemství; 6 záměrných chyb v migraci (špatný práh, chybějící pauza, bez
  obnovení, bez revoke…) test všechny zachytil.
- **Neověřeno:** běh testu proti skutečnému schématu Supabase (rollback suchý běh),
  skutečné doručení do Telegramu a kladná cesta admina. Provést před nasazením.
