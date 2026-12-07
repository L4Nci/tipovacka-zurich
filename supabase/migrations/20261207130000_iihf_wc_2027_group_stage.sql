-- Hokejové MS 2027: základní část (56 zápasů, obě skupiny).
-- Zdroj: rozpis zadaný vlastníkem (skupiny A i B, místní čas SELČ = UTC+2),
-- zkontrolovaný proti oficiální stránce IIHF (prvních 6 zápasů), článku NHL.com
-- (18 zápasů skupiny A s DE/AT/CH), finskému programu (7 zápasů FIN) a programu USA.
-- Kontroly generátoru: každá dvojice ve skupině právě jednou, každý tým 7 zápasů,
-- žádný tým dvakrát ve stejný čas, odstup mezi zápasy týmu aspoň 20 h.
-- Uzávěrka zápasu = začátek − 5 min (stejně jako NHL). Zamčení tipu na vítěze turnaje
-- je automatické: politika longterm_predictions zavírá tip při začátku prvního zápasu
-- turnaje (13. 5. 2027 20:20 SELČ = 18:20 UTC).
-- Playoff (QF 27. 5., SF 29. 5., bronz a finále 30. 5.) se zakládá, až budou známí účastníci.
-- Turnaj zůstává HIDDEN, dokud ho vlastník neaktivuje.
-- Zpět: DELETE FROM public.matches WHERE tournament_id = 'iihf-wc-2027';

INSERT INTO public.matches (id, tournament_id, home_participant_id, away_participant_id, start_time_utc, lock_time_utc, status, stage)
SELECT v.id, v.tournament_id, v.home, v.away, v.start_time_utc::timestamptz, v.lock_time_utc::timestamptz, 'scheduled', v.stage
FROM (VALUES
('iihf-wc-2027-g01','iihf-wc-2027','hockey-iihf-sui','hockey-iihf-ger','2027-05-13 18:20:00+00','2027-05-13 18:15:00+00','Group A'),
('iihf-wc-2027-g02','iihf-wc-2027','hockey-iihf-cze','hockey-iihf-nor','2027-05-14 14:20:00+00','2027-05-14 14:15:00+00','Group B'),
('iihf-wc-2027-g03','iihf-wc-2027','hockey-iihf-ukr','hockey-iihf-swe','2027-05-14 14:20:00+00','2027-05-14 14:15:00+00','Group A'),
('iihf-wc-2027-g04','iihf-wc-2027','hockey-iihf-can','hockey-iihf-usa','2027-05-14 18:20:00+00','2027-05-14 18:15:00+00','Group B'),
('iihf-wc-2027-g05','iihf-wc-2027','hockey-iihf-fin','hockey-iihf-lat','2027-05-14 18:20:00+00','2027-05-14 18:15:00+00','Group A'),
('iihf-wc-2027-g06','iihf-wc-2027','hockey-iihf-svk','hockey-iihf-den','2027-05-15 10:20:00+00','2027-05-15 10:15:00+00','Group B'),
('iihf-wc-2027-g07','iihf-wc-2027','hockey-iihf-kaz','hockey-iihf-cze','2027-05-15 14:20:00+00','2027-05-15 14:15:00+00','Group B'),
('iihf-wc-2027-g08','iihf-wc-2027','hockey-iihf-sui','hockey-iihf-slo','2027-05-15 14:20:00+00','2027-05-15 14:15:00+00','Group A'),
('iihf-wc-2027-g09','iihf-wc-2027','hockey-iihf-hun','hockey-iihf-can','2027-05-15 18:20:00+00','2027-05-15 18:15:00+00','Group B'),
('iihf-wc-2027-g10','iihf-wc-2027','hockey-iihf-aut','hockey-iihf-ger','2027-05-15 18:20:00+00','2027-05-15 18:15:00+00','Group A'),
('iihf-wc-2027-g11','iihf-wc-2027','hockey-iihf-svk','hockey-iihf-kaz','2027-05-16 10:20:00+00','2027-05-16 10:15:00+00','Group B'),
('iihf-wc-2027-g12','iihf-wc-2027','hockey-iihf-swe','hockey-iihf-lat','2027-05-16 10:20:00+00','2027-05-16 10:15:00+00','Group A'),
('iihf-wc-2027-g13','iihf-wc-2027','hockey-iihf-hun','hockey-iihf-den','2027-05-16 14:20:00+00','2027-05-16 14:15:00+00','Group B'),
('iihf-wc-2027-g14','iihf-wc-2027','hockey-iihf-sui','hockey-iihf-fin','2027-05-16 14:20:00+00','2027-05-16 14:15:00+00','Group A'),
('iihf-wc-2027-g15','iihf-wc-2027','hockey-iihf-nor','hockey-iihf-usa','2027-05-16 18:20:00+00','2027-05-16 18:15:00+00','Group B'),
('iihf-wc-2027-g16','iihf-wc-2027','hockey-iihf-ger','hockey-iihf-ukr','2027-05-16 18:20:00+00','2027-05-16 18:15:00+00','Group A'),
('iihf-wc-2027-g17','iihf-wc-2027','hockey-iihf-can','hockey-iihf-nor','2027-05-17 14:20:00+00','2027-05-17 14:15:00+00','Group B'),
('iihf-wc-2027-g18','iihf-wc-2027','hockey-iihf-slo','hockey-iihf-swe','2027-05-17 14:20:00+00','2027-05-17 14:15:00+00','Group A'),
('iihf-wc-2027-g19','iihf-wc-2027','hockey-iihf-usa','hockey-iihf-cze','2027-05-17 18:20:00+00','2027-05-17 18:15:00+00','Group B'),
('iihf-wc-2027-g20','iihf-wc-2027','hockey-iihf-aut','hockey-iihf-fin','2027-05-17 18:20:00+00','2027-05-17 18:15:00+00','Group A'),
('iihf-wc-2027-g21','iihf-wc-2027','hockey-iihf-kaz','hockey-iihf-den','2027-05-18 14:20:00+00','2027-05-18 14:15:00+00','Group B'),
('iihf-wc-2027-g22','iihf-wc-2027','hockey-iihf-ukr','hockey-iihf-aut','2027-05-18 14:20:00+00','2027-05-18 14:15:00+00','Group A'),
('iihf-wc-2027-g23','iihf-wc-2027','hockey-iihf-svk','hockey-iihf-hun','2027-05-18 18:20:00+00','2027-05-18 18:15:00+00','Group B'),
('iihf-wc-2027-g24','iihf-wc-2027','hockey-iihf-lat','hockey-iihf-sui','2027-05-18 18:20:00+00','2027-05-18 18:15:00+00','Group A'),
('iihf-wc-2027-g25','iihf-wc-2027','hockey-iihf-usa','hockey-iihf-kaz','2027-05-19 14:20:00+00','2027-05-19 14:15:00+00','Group B'),
('iihf-wc-2027-g26','iihf-wc-2027','hockey-iihf-ger','hockey-iihf-fin','2027-05-19 14:20:00+00','2027-05-19 14:15:00+00','Group A'),
('iihf-wc-2027-g27','iihf-wc-2027','hockey-iihf-cze','hockey-iihf-hun','2027-05-19 18:20:00+00','2027-05-19 18:15:00+00','Group B'),
('iihf-wc-2027-g28','iihf-wc-2027','hockey-iihf-slo','hockey-iihf-ukr','2027-05-19 18:20:00+00','2027-05-19 18:15:00+00','Group A'),
('iihf-wc-2027-g29','iihf-wc-2027','hockey-iihf-can','hockey-iihf-svk','2027-05-20 14:20:00+00','2027-05-20 14:15:00+00','Group B'),
('iihf-wc-2027-g30','iihf-wc-2027','hockey-iihf-swe','hockey-iihf-aut','2027-05-20 14:20:00+00','2027-05-20 14:15:00+00','Group A'),
('iihf-wc-2027-g31','iihf-wc-2027','hockey-iihf-den','hockey-iihf-nor','2027-05-20 18:20:00+00','2027-05-20 18:15:00+00','Group B'),
('iihf-wc-2027-g32','iihf-wc-2027','hockey-iihf-ger','hockey-iihf-slo','2027-05-20 18:20:00+00','2027-05-20 18:15:00+00','Group A'),
('iihf-wc-2027-g33','iihf-wc-2027','hockey-iihf-can','hockey-iihf-kaz','2027-05-21 14:20:00+00','2027-05-21 14:15:00+00','Group B'),
('iihf-wc-2027-g34','iihf-wc-2027','hockey-iihf-lat','hockey-iihf-ukr','2027-05-21 14:20:00+00','2027-05-21 14:15:00+00','Group A'),
('iihf-wc-2027-g35','iihf-wc-2027','hockey-iihf-usa','hockey-iihf-hun','2027-05-21 18:20:00+00','2027-05-21 18:15:00+00','Group B'),
('iihf-wc-2027-g36','iihf-wc-2027','hockey-iihf-swe','hockey-iihf-sui','2027-05-21 18:20:00+00','2027-05-21 18:15:00+00','Group A'),
('iihf-wc-2027-g37','iihf-wc-2027','hockey-iihf-nor','hockey-iihf-kaz','2027-05-22 10:20:00+00','2027-05-22 10:15:00+00','Group B'),
('iihf-wc-2027-g38','iihf-wc-2027','hockey-iihf-aut','hockey-iihf-slo','2027-05-22 10:20:00+00','2027-05-22 10:15:00+00','Group A'),
('iihf-wc-2027-g39','iihf-wc-2027','hockey-iihf-den','hockey-iihf-cze','2027-05-22 14:20:00+00','2027-05-22 14:15:00+00','Group B'),
('iihf-wc-2027-g40','iihf-wc-2027','hockey-iihf-lat','hockey-iihf-ger','2027-05-22 14:20:00+00','2027-05-22 14:15:00+00','Group A'),
('iihf-wc-2027-g41','iihf-wc-2027','hockey-iihf-svk','hockey-iihf-usa','2027-05-22 18:20:00+00','2027-05-22 18:15:00+00','Group B'),
('iihf-wc-2027-g42','iihf-wc-2027','hockey-iihf-fin','hockey-iihf-ukr','2027-05-22 18:20:00+00','2027-05-22 18:15:00+00','Group A'),
('iihf-wc-2027-g43','iihf-wc-2027','hockey-iihf-hun','hockey-iihf-nor','2027-05-23 14:20:00+00','2027-05-23 14:15:00+00','Group B'),
('iihf-wc-2027-g44','iihf-wc-2027','hockey-iihf-sui','hockey-iihf-aut','2027-05-23 14:20:00+00','2027-05-23 14:15:00+00','Group A'),
('iihf-wc-2027-g45','iihf-wc-2027','hockey-iihf-den','hockey-iihf-can','2027-05-23 18:20:00+00','2027-05-23 18:15:00+00','Group B'),
('iihf-wc-2027-g46','iihf-wc-2027','hockey-iihf-fin','hockey-iihf-swe','2027-05-23 18:20:00+00','2027-05-23 18:15:00+00','Group A'),
('iihf-wc-2027-g47','iihf-wc-2027','hockey-iihf-kaz','hockey-iihf-hun','2027-05-24 14:20:00+00','2027-05-24 14:15:00+00','Group B'),
('iihf-wc-2027-g48','iihf-wc-2027','hockey-iihf-slo','hockey-iihf-lat','2027-05-24 14:20:00+00','2027-05-24 14:15:00+00','Group A'),
('iihf-wc-2027-g49','iihf-wc-2027','hockey-iihf-cze','hockey-iihf-svk','2027-05-24 18:20:00+00','2027-05-24 18:15:00+00','Group B'),
('iihf-wc-2027-g50','iihf-wc-2027','hockey-iihf-ukr','hockey-iihf-sui','2027-05-24 18:20:00+00','2027-05-24 18:15:00+00','Group A'),
('iihf-wc-2027-g51','iihf-wc-2027','hockey-iihf-usa','hockey-iihf-den','2027-05-25 10:20:00+00','2027-05-25 10:15:00+00','Group B'),
('iihf-wc-2027-g52','iihf-wc-2027','hockey-iihf-fin','hockey-iihf-slo','2027-05-25 10:20:00+00','2027-05-25 10:15:00+00','Group A'),
('iihf-wc-2027-g53','iihf-wc-2027','hockey-iihf-nor','hockey-iihf-svk','2027-05-25 14:20:00+00','2027-05-25 14:15:00+00','Group B'),
('iihf-wc-2027-g54','iihf-wc-2027','hockey-iihf-lat','hockey-iihf-aut','2027-05-25 14:20:00+00','2027-05-25 14:15:00+00','Group A'),
('iihf-wc-2027-g55','iihf-wc-2027','hockey-iihf-cze','hockey-iihf-can','2027-05-25 18:20:00+00','2027-05-25 18:15:00+00','Group B'),
('iihf-wc-2027-g56','iihf-wc-2027','hockey-iihf-ger','hockey-iihf-swe','2027-05-25 18:20:00+00','2027-05-25 18:15:00+00','Group A')
) AS v(id, tournament_id, home, away, start_time_utc, lock_time_utc, stage)
WHERE EXISTS (SELECT 1 FROM public.tournaments t WHERE t.id = v.tournament_id)
ON CONFLICT (id) DO NOTHING;
