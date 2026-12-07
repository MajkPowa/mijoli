# Mijoli — e-shop preview

Animated, responsive Czech storefront with 46 products, catalog search, filters, product details, favorites, a persistent cart, and a three-step demo checkout.

**Primary website:** https://www.mijoli.com/

The custom domain was connected and verified over HTTPS on 2 November 2026. Both `mijoli.com` and `www.mijoli.com` have a valid certificate, and HTTPS enforcement is enabled. The previous address, `https://majkpowa.github.io/mijoli/`, redirects to the custom domain while it is configured and is not an independent fallback. Configuration, validation and rollback are recorded in [the deployment note](docs/custom-domain-deployment.md).

This is a design preview. Checkout does not submit orders or process payments. Product prices and availability are a snapshot of the source catalog, not a live inventory feed.

The custom checkout on `www.mijoli.com` offers two Zásilkovna services in the Czech Republic. Home delivery collects a street address, city and postcode. For pickup points and Z-BOXes the customer chooses a destination in [Packeta’s official widget](https://docs.packeta.com/docs/pudo-delivery/widget/), using the public `packeta-widget-key` in `dist/index.html`. The selected destination stays in memory for the order review. Both services show the product subtotal while customer shipping prices are pending. The cart and checkout use [Zásilkovna’s official Czech logo](https://www.zasilkovna.cz/pro-media).

## Run locally

```sh
python -m http.server 4173 --directory dist
```

Then open http://localhost:4173/.

## Deploy

Push changes to `main`. GitHub Actions checks the JavaScript and publishes `dist/` to GitHub Pages. No build step or package installation is required.

The repository contains the website, its image assets and publishing configuration. Botanical campaign photographs were created with ImageGen. Product thumbnails are ImageGen edits of the source store's real packaging, with a consistent square composition and natural light. Catalog content describes the source store's products. The homepage hero features real catalog packaging.

## Mobile experience

Version 1.1 adds a portrait hero, native swipeable product gallery with a grid alternative, thumb-friendly bottom navigation, category/availability/sort filters, and full-height product details with a fixed purchase bar. Modal navigation preserves search context and keyboard focus. Inputs use 16px text, controls account for safe areas, and motion respects reduced-motion preferences.

All 36 SVG icons are original Mijoli artwork. The shared sprite is `dist/icons.svg`; the [icon gallery](https://www.mijoli.com/iconography.html) shows every symbol at multiple sizes.

## Version 2.0 — October 2026

The storefront now uses the supplied Refero style as its visual direction: forest green and warm white, light Inter headings, monospaced labels, pill controls, flat surfaces and restrained motion. The new layout includes featured products, interactive editorial tabs, a three-step catalog finder, botanical imagery, a daily ritual section and an oversized wordmark footer. Product selection, favorites, search, cart and demo checkout remain functional.

Four original ImageGen campaign photographs live in `dist/assets/seed/` with optimized WebP versions for the website and PNG masters. The hero uses separate landscape and portrait compositions. Prompts are recorded in `image-prompts-seed.txt`.

Verification covered desktop, narrow mobile and tablet layouts, menu closing, keyboard tabs, finder results including unavailable stock, search, product paging, cart quantity totals and all three demo checkout steps. All local references and 46 catalog image paths were checked. Directional icons remain inline SVG paths to avoid emoji rendering on phones.

## Version 2.1 — square product photography

All 46 catalog items now have their own ImageGen edit using the real package as a visual reference. The new photographs use warm stone surfaces, natural light and a close 1:1 composition. Card images fill the square without extra padding or a multiply blend; product details, search and cart use the same photographs. Source images are preserved through each item's `sourceImage` field.

PNG masters and optimized WebP files live in `dist/assets/products-editorial/`. Three previously missing package photographs (CBD, Chlap and Paměť) and a sharper Synbiotika source were supplied by the user. The additional Queen Bee and Oči photographs are prepared as image assets; these two items are not added to the catalog without product records or prices.

The complete prompt set and image lineage are recorded in `image-prompts-products.json`. Product identity, label names and unusual package forms were reviewed against the inputs. Prices, stock and checkout behavior are unchanged.

The [photography review page](https://www.mijoli.com/product-photos.html) shows all 48 images, offers PNG downloads and switches between the new photographs and source images. Every output is 1254 × 1254; the optimized WebP collection totals approximately 5.24 MB.

## Version 2.1.1 — real products in the hero

The desktop and mobile hero now show actual in-stock products from the catalog: Imunita (129), ADAPTOGAP (48) and Vitamin D3 K2 (81). All three ImageGen edits use the corresponding product photographs as packaging references. Separate landscape, tablet and portrait compositions keep the text area clear and preserve labels and complete packages across phone, tablet and desktop layouts.

Final assets: `dist/assets/seed/hero-products-wide.{png,webp}`, `dist/assets/seed/hero-products-tablet.{png,webp}` and `dist/assets/seed/hero-products-portrait.{png,webp}`. Exact prompts and reference paths: `image-prompts-hero-products.json`.


## Version 2.2 — UI and UX foundations

The catalog is now before the longer brand story, with quick category entrances and a direct shopping CTA. Search lives in the catalog, matches multiword queries without diacritics and shares its state through URL parameters. The search overlay offers the complete result set. Category, query, availability and sort have individually removable chips; filters and stock are accessible on desktop and mobile. All four catalog categories are visible.

The interface uses shared semantic color, type, spacing, control and radius tokens in `dist/experience.css`. Secondary text and control outlines have stronger contrast. Shopping metadata is at least 12px, long product information uses 16px, quantity controls stay 44px wide and keyboard focus survives updates. Mobile starts in a two-column grid, with a large-card option; tablet uses two columns. The new gallery symbol extends the original set to 36 SVG icons.

The separate [design and UX manual](https://www.mijoli.com/design-system.html) documents branding, colors, typography, iconography, spacing, components/states, IA, user flows, three hypothetical personas, six user stories with acceptance criteria and a five-participant research plan. No customer interviews or moderated user tests have taken place. Technical checks are recorded in `QA-2.2.0.md`.
