# Noční zálohy databáze (7. 12. 2026)

**Stav: připraveno, ale plánované spouštění je vypnuté** (úkol pro vlastníka: nastavit klíč, bucket a secrets, pak odkomentovat `schedule` v `.github/workflows/db-backup.yml`). Role `backup_reader` je v DB, ale bez hesla.

**Princip:** GitHub Actions každou noc (02:41 UTC) vytvoří `pg_dump`, ověří ho, **zašifruje veřejným klíčem (age)**
a nahraje do **soukromého bucketu** (Cloudflare R2). Dump se nikdy neukládá jako artefakt workflow (repozitář je veřejný).
Soukromý klíč na obnovu má jen vlastník (správce hesel), v repozitáři ani v Actions není.

## Cena a limity (ověřeno 7. 12. 2026)
| Část | Limit | Naše spotřeba |
| --- | --- | --- |
| GitHub Actions (veřejné repo) | zdarma | ~1–2 min denně |
| Cloudflare R2 | 10 GB uložiště zdarma, výstup bez poplatku | databáze má ~20 MB, 30 dní ≈ stovky MB |
| Supabase | zálohy se čtou přes spojení, výstup 5 GB/měsíc na free | ~20 MB × 30 = stovky MB |
| Supabase Pro | **nepotřeba** | – |

Zálohy nezastaví žádný jiný limit. Spojení je omezené na 2 současná (`CONNECTION LIMIT 2`) a běží jen pár sekund.

## Co je v záloze
Schémata `public` a `tipovacka_private` (herní data). Schéma `auth` ne (po odchodu na Clerk tam nejsou aktivní účty).
Role `backup_reader` je jen pro čtení (`default_transaction_read_only`), nemá heslo v repozitáři ani v migraci.

## Jednorázové nastavení (vlastník)
1. **Klíč age** (na svém počítači, ne v repozitáři): `age-keygen -o pickbravo-backup-key.txt`
   - veřejný klíč (`age1...`) půjde do GitHub secret, soubor s klíčem **ulož do správce hesel** a smaž z disku.
2. **Heslo role** v Supabase SQL editoru (vymysli dlouhé náhodné): `ALTER ROLE backup_reader PASSWORD '...';`
3. **Cloudflare R2**: vytvoř soukromý bucket (např. `pickbravo-backups`), API token „Object Read & Write“ jen pro tento bucket.
   - v bucketu nastav pravidlo životního cyklu: smazat objekty v `db/` po 30 dnech.
4. **GitHub → Settings → Secrets → Actions** (Repository secrets):
   - `BACKUP_DATABASE_URL` – z Supabase „Connect“ → **Session pooler**, uživatel `backup_reader.<project-ref>`, tvoje heslo
   - `AGE_PUBLIC_KEY`
   - `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`
   - volitelně `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` (upozornění při selhání zálohy)
5. Odkomentuj `schedule` ve workflow. Spusť workflow ručně (Actions → Nightly encrypted DB backup → Run workflow) a zkontroluj, že soubor v bucketu je.

## Obnova a test obnovy
```
age -d -i pickbravo-backup-key.txt -o backup.dump tipovacka-....dump.age
RESTORE_TEST_DATABASE_URL=postgresql://... scripts/backup-restore-check.sh tipovacka-....dump.age pickbravo-backup-key.txt
```
Skript odmítne obnovu do Supabase. Test obnovy dělej do prázdné lokální databáze **jednou měsíčně** a po každé větší změně schématu.

## Rizika
- GitHub vypíná plánované workflow po 60 dnech bez aktivity v repozitáři; repo je aktivní, ale po delší pauze zkontroluj záložku Actions.
- Ztráta soukromého klíče = zálohy jsou nečitelné. Drž ho na dvou místech (správce hesel + offline).
- Dump chrání šifrování, ne obsah: v záloze jsou osobní údaje hráčů. Patří do evidence zpracování (právní balík).
- Záloha je denní, tedy ztráta až 24 h dat. Bez Supabase Pro není obnova k libovolnému okamžiku.

## Ověřeno
Celý řetězec (dump → kontrola tabulek → šifrování → dešifrování → obnova do prázdné DB, ochrana proti obnově do Supabase) jsem
vyzkoušel na lokálním PostgreSQL 16. Skutečný běh proti Supabase a R2 a PostgreSQL 17 klient v Actions se ověří prvním ručním spuštěním.
