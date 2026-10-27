# Wordmark v1 — Playfair Display italic

The Wild Less Traveled's first wordmark was a single line of type: **"The Wild Less Traveled"**, set in
Playfair Display italic 500 at 28 px (26 px on mobile), gold `#C8A064`, at the top left over the live
valley. It was `<div class="brand-title">` in `src/ui/Overlay.ts`, styled by `.brand-title` in
`src/style.css`. `Overlay.update()` also wrote `titleEl.style.color = '#C8A064'` on every frame. That
was a leftover constant, not a day/night or look hook.

![The Playfair wordmark, settled in the corner](classic-settled.png)

## Why it was set aside

On 2026-10-27 Chris said: *"I don't like those logo text anymore. make something custom instead of off
the shelf typography. That feels wild, rugged and earthy with motion."* A bookish serif italic in
brass read as a lifestyle blog, not as a place.

It was replaced by **Summit**, a custom-drawn and animated SVG wordmark in `src/brand/`. In Summit
the W is the peak, with a snowline cut into the wood. The comparison of all eight directions is in
`_design-reviews/2026-10-27-twlt-wordmark.html`.

## Restore

Nothing was deleted. The text line is still live as the `classic` wordmark, and it is also the
fallback whenever a drawn mark cannot be mounted:

- `?wordmark=classic`;
- `localStorage['twlt-wordmark'] = 'classic'`;
- `__twlt.setWordmark('classic')`.

To make it the default again, set `DEFAULT_WORDMARK = 'classic'` in `src/brand/index.ts`.
