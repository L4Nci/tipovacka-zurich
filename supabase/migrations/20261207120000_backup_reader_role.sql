-- Jen-čtecí role pro noční zálohu (GitHub Actions -> šifrovaný dump).
--
-- * LOGIN bez hesla: heslo nastaví vlastník sám v SQL editoru Supabase
--   (ALTER ROLE backup_reader PASSWORD '...'), do repozitáře ani do chatu nepatří.
-- * BYPASSRLS, jinak by pg_dump vynechal řádky chráněné RLS.
-- * default_transaction_read_only = on: i při úniku hesla nejde nic zapsat.
-- * Čte jen schémata public a tipovacka_private (herní data). Schéma auth se
--   nezálohuje (po odchodu na Clerk tam nejsou aktivní účty).
-- * Nemá žádné EXECUTE na funkcích a nemůže měnit nic.
--
-- Zpět: DROP OWNED BY backup_reader; DROP ROLE backup_reader;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'backup_reader') THEN
    CREATE ROLE backup_reader LOGIN BYPASSRLS NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE CONNECTION LIMIT 2;
  END IF;
END $$;

ALTER ROLE backup_reader SET default_transaction_read_only = on;
ALTER ROLE backup_reader SET statement_timeout = '10min';

GRANT USAGE ON SCHEMA public, tipovacka_private TO backup_reader;
GRANT SELECT ON ALL TABLES IN SCHEMA public, tipovacka_private TO backup_reader;
GRANT SELECT ON ALL SEQUENCES IN SCHEMA public, tipovacka_private TO backup_reader;

-- Nové tabulky se do zálohy dostanou automaticky.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT SELECT ON TABLES TO backup_reader;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA tipovacka_private GRANT SELECT ON TABLES TO backup_reader;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT SELECT ON SEQUENCES TO backup_reader;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA tipovacka_private GRANT SELECT ON SEQUENCES TO backup_reader;
