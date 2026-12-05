# Bezpečnostní hlavičky a CSP (Report-Only)

Stav k 5. 12. 2026. Nastaveno v `netlify.toml` (`[[headers]]`).

## Co je zapnuté hned (bezpečné)
- `X-Content-Type-Options: nosniff`
- `Referrer-Policy: strict-origin-when-cross-origin`
- `Permissions-Policy`: kamera, mikrofon, poloha, platby, USB vypnuté
- `X-Frame-Options: DENY` (appku nelze vkládat do cizího iframe)

## Co je jen hlášení (nic neblokuje)
`Content-Security-Policy-Report-Only` – porušení se jen zapíše do konzole prohlížeče.

Povolené zdroje: vlastní doména, Clerk, Supabase (https + wss), Cloudflare challenge (Clerk captcha),
vlajky (flagcdn, flagicons), loga (football-data, NHL, Wikimedia, TheSportsDB), UFC obrázky (cloudfront),
Stripe jen pro odeslání formuláře.

## Postup k vynucení
1. Nasadit preview, projít přihlášení, lobby, tipy, MMA, hokej, fakturaci.
2. V konzoli (F12) hledat „Content Security Policy“ – každé hlášení buď doplnit do povolených, nebo je to chyba.
3. Po týdnu bez hlášení přepnout hlavičku na `Content-Security-Policy` (bez `-Report-Only`).
4. Pokud Clerk poběží na vlastní doméně (např. clerk.pickbravo.com), přidat ji do `script-src`, `connect-src`, `frame-src`.

## Bez sběrného endpointu
Záměrně není `report-uri`: každé hlášení by byl dotaz na Netlify funkci (kredity). Případně později Supabase Edge Function.
