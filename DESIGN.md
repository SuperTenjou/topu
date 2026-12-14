# DESIGN.md: 3yo Topu

**Design Read:** a personal cycle and love-note companion for one person (Zarifah), in an iOS-native language with a soft pink and butter-yellow "fluffy" identity. Dial **ENERGY 2 / RHYTHM 2 / MOTION 2**.

Direction came from Efey: soft pink + soft yellow, fluffy, very cute pastel, and "iOS-made, Mac-made". The pastel palette and iOS look are the owner's brand direction, so they are kept on purpose (antislop R-01, R-30, R-37).

## Decisions and their one-line reasons (R-31)

| Decision | Reason |
|---|---|
| Palette: blush pink `#f7c3d2`, butter `#f8dc8c`, cream background `#fff8f2` | The colours Efey asked for. Pink also means "period", butter means "your window", so the colours carry meaning. |
| One accent: deep rose `#ad3560` (`#f2a0bb` in dark mode) | Pastels are too light for text and buttons; one deeper rose passes contrast and marks every action and key number. |
| Ink `#3a2830` (warm cocoa) instead of black | Softer than black so the screens feel cosy, still well above 4.5:1 contrast. |
| Font: `ui-rounded` (SF Pro Rounded on iPhone) | It's Apple's own rounded system font, so it reads as both iOS-native and soft. Nothing to download. |
| Identity motif: **beads** (small round dots) | One bead per cycle day on the ring, the same beads count down to the meetup, mark logged days in the calendar, and pulse as the loading indicator. |
| Today screen focal point: the bead ring | The one question she opens the app for is "when is it coming?", so it gets the biggest element. |
| Cards with varied sizes (hero 28px radius, cards 20px, buttons 14px, chips pill) | Radius follows importance; only chips are pills (R-11). |
| Shadow only on the Today ring card and sheets | Those are the only two raised surfaces (R-12). |
| Blur only on the tab bar | Matches iOS tab bars; it's the single glass surface (R-10). |
| Icons drawn for the app, filled rounded strokes | Generic icon libraries look templated; these match the bead motif (R-04). |
| Motion: sheet slide-up, letter reveal, loading beads | Each shows a change of state. All off under reduced motion (R-19, R-39). |
| Dark mode follows the iPhone setting | She may check it at night in bed; a bright cream screen would be harsh. Both modes are styled (R-21, R-34). |
| Admin portal is butter-led (yellow icon, yellow countdown) | So Efey never confuses his portal with her app on his Home Screen. |
| App icon: "Topu" wordmark in a bead ring | Honest placeholder built from the name and the motif (R-23). Swap in your own art any time: replace the PNGs in `app/icons/` and `admin/icons/`. |

## Copy rules

- No em dashes. Plain, warm sentences.
- No made-up numbers: every number on screen comes from her own logs or the meetup date.
- Buttons say exactly what happens: "My period started", "Send to Zarifah now", "Open this letter".
