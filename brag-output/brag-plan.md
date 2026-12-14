# /brag plan — SG Finance Planner

**Format:** landscape 1920×1080, 30 fps, 20.0 s (600 frames). **Tone:** `polished` with an app-store lift: calm, confident, specific.
**Source:** the real app (`webapp/`) running locally, showing the **sample account's** data (read from Supabase, served to the real screens through the app's own route handlers). No real customer data; the account is a demo account.

## Rubric
- **What is it?** A personal finance planner built for Singapore: cashflow, CPF, BTO, FIRE, cards and investments in one place.
- **Who for / what it does:** Singaporeans planning their money around CPF and an HDB flat. It answers "where did it go", "will my CPF cover the BTO" and "when could I stop working".
- **What sets it apart:** It speaks Singapore: CPF OA/SA/MA, BTO grants and AFL/keys timelines, CPF LIFE in the FIRE maths, SG card rewards.
- **Most impressive claim (shown, not invented):** "Estimated FIRE age 48" and "CPF OA at key collection: Covered (+$69,223)".
- **Visual hook:** the 25-item sidebar cascading in, then the net-worth line drawing itself.
- **Real UI shown:** Financial Health, Dashboard, BTO Planner, FIRE Planner, all captured from the running app.
- **Share caption:** "CPF, BTO, FIRE: one planner that actually speaks Singapore."

## Identity (from `webapp/app/globals.css`)
paper `#f4f1e8` · ink `#11201a` · moss `#2f5d3a` · rust `#b5482e` · gold `#c08a2e` · line `#dcd4bd`
Display: the app's serif stack (renders as Liberation Serif here). UI: Inter.

## Music
120 BPM (one beat = 0.5 s = 15 frames), A minor → C major feel, soft kick + shaker + sub bass + warm pad; every cut on a bar or half-bar. SFX (soft tick on card pops, low whoosh on scene changes) tuned to A and kept under the music.

## Storyboard (cuts on beats)
| # | Time | Scene | On screen |
|---|------|-------|-----------|
| 1 | 0.0–3.0 | **Hook** | The real sidebar slides in at left and its 25 items cascade in on the beat. Right: serif headline "Your whole money life," then "the Singapore way." |
| 2 | 3.0–6.5 | **Reveal: net worth** | Financial Health net-worth card scales up from centre; the real chart is revealed left→right as if drawing. Then the four health cards pop one by one. Caption: "Net worth, runway, savings rate: always current." |
| 3 | 6.5–10.0 | **Where it went** | Dashboard "Income vs spending" chart (bars revealed bottom-up) beside "Where your money went". Caption: "See exactly where it went." |
| 4 | 10.0–14.0 | **BTO** | Kicker "TENGAH PARKVIEW · JUN 25 LAUNCH", then the four headline cards pop in; "Covered (+$69,223)" gets a moss glow. Caption: "Will your CPF cover the BTO? Know before keys." |
| 5 | 14.0–17.5 | **FIRE** | FIRE overview card; "48" lands big; projected-wealth chart sweeps in. Caption: "…and when you could stop working." |
| 6 | 17.5–20.0 | **Outro** | Kicker "PERSONAL FINANCE · SINGAPORE", serif lockup "SG Finance Planner", line "Cashflow · CPF · BTO · FIRE — one planner." |

Durations: 3.0 + 3.5 + 3.5 + 4.0 + 3.5 + 2.5 = 20.0 s.

## Data note
All figures are from the sample account (tricix.gxh@gmail.com is a demo account). The video shows no email address, name or account identifier.
