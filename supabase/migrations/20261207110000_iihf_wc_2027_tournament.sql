-- Hokejové MS 2027 (Düsseldorf a Mannheim, 14.–30. 5. 2027): základní data.
-- Turnaj je HIDDEN: nezobrazí se hráčům, nesynchronizuje se a nehlídá ho semafor.
-- Aktivace (status = 'active') až po importu ověřeného rozpisu a zapnutí cronu.
-- Zápasy se záměrně nezakládají: kompletní oficiální rozpis ještě nebyl ověřen
-- po jednom zápase (viz docs/hockey-ms-2027-source-plan.md).
--
-- Skupina A (Mannheim): SUI FIN SWE GER LAT AUT SLO UKR
-- Skupina B (Düsseldorf): CAN USA CZE SVK DEN NOR KAZ HUN
-- Zpět: DELETE FROM public.tournaments WHERE id = 'iihf-wc-2027';
--       DELETE FROM public.participants WHERE id LIKE 'hockey-iihf-%';

INSERT INTO public.participants (id, sport_id, name, short_name, type, flag_code) VALUES
('hockey-iihf-sui', 'hockey', 'Switzerland', 'SUI', 'team', '🇨🇭'),
('hockey-iihf-fin', 'hockey', 'Finland', 'FIN', 'team', '🇫🇮'),
('hockey-iihf-swe', 'hockey', 'Sweden', 'SWE', 'team', '🇸🇪'),
('hockey-iihf-ger', 'hockey', 'Germany', 'GER', 'team', '🇩🇪'),
('hockey-iihf-lat', 'hockey', 'Latvia', 'LAT', 'team', '🇱🇻'),
('hockey-iihf-aut', 'hockey', 'Austria', 'AUT', 'team', '🇦🇹'),
('hockey-iihf-slo', 'hockey', 'Slovenia', 'SLO', 'team', '🇸🇮'),
('hockey-iihf-ukr', 'hockey', 'Ukraine', 'UKR', 'team', '🇺🇦'),
('hockey-iihf-can', 'hockey', 'Canada', 'CAN', 'team', '🇨🇦'),
('hockey-iihf-usa', 'hockey', 'USA', 'USA', 'team', '🇺🇸'),
('hockey-iihf-cze', 'hockey', 'Czechia', 'CZE', 'team', '🇨🇿'),
('hockey-iihf-svk', 'hockey', 'Slovakia', 'SVK', 'team', '🇸🇰'),
('hockey-iihf-den', 'hockey', 'Denmark', 'DEN', 'team', '🇩🇰'),
('hockey-iihf-nor', 'hockey', 'Norway', 'NOR', 'team', '🇳🇴'),
('hockey-iihf-kaz', 'hockey', 'Kazakhstan', 'KAZ', 'team', '🇰🇿'),
('hockey-iihf-hun', 'hockey', 'Hungary', 'HUN', 'team', '🇭🇺')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.tournaments (id, sport_id, slug, name, status, external_id) VALUES
('iihf-wc-2027', 'hockey', 'iihf-wc-2027', 'MS v hokeji 2027', 'hidden', 'thesportsdb:4976:2027')
ON CONFLICT (id) DO NOTHING;
