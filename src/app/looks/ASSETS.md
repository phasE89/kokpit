# Pictures and fonts of the scenes (Noční stůl)

Where the files in `stul/` come from. Nothing here is a stock or third-party photograph and
nothing shows a real place, product or logo.

## Pictures

Every picture was generated on 10 December 2026 with ChatGPT's image generation (through the Codex CLI) from our own
text prompts — objects on a transparent or plain background with "no text, no numerals, no logos". They were then
processed locally: cut out, cropped, scaled down, split into nine-slice frames, colour-evened, saved as WebP.
Text, numbers, lamps' glow, needles, stamps, paper and everything that carries state is HTML and CSS drawn over them.

| look | files | what they are |
|---|---|---|
| Noční stůl | `leather` `lamp` `plate` `holder` `disc` `clip` `jewel-on` `jewel-off` `corner*` `ring` `ring-edge` `calendar` `gauge` `envelope` `envelope-front` `pen` `dossier` `ruler` (.webp) | a seamless tile of bridle leather, a banker's lamp from above, brass objects (name plate, label holder, counter disc, paper clip, book corners, a binder ring as an arch with its shadow, through two punched holes (`ring`) or from a socket on the spine into one hole (`ring-edge`) — the far half of the drawn ring; arch, holes and shadow composed locally, block calendar, a round gauge with a blank black dial (its scale and needle are drawn in CSS), ruler), a manila envelope, a fountain pen, a leather dossier |

Rule of sharpness: a picture is never shown larger than its own pixels at a device pixel ratio of 1.75 (a 2200 px wide
window = 3850 device pixels). Large surfaces are tiles or nine-slice frames, small objects are cut-outs.

## Font

`stul/newsreader-latin.woff2`, `stul/newsreader-latin-ext.woff2` — Newsreader (variable, weights 400–700) by
Production Type, © 2020 The Newsreader Project Authors, SIL Open Font License 1.1: `stul/OFL.txt`. Used unmodified,
only in Noční stůl.
