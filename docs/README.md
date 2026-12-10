# SplitPro docs

The developer docs at [splitpro.app/docs](https://splitpro.app/docs), built with
[Fumadocs](https://fumadocs.dev) from the `+next+fuma-docs-mdx+static` template.

It is its own Next.js app with its own dependencies. It exports static files, which the app
serves from `public/docs`. `pnpm build` in the repo root does all of it (`pnpm docs:build`).

## Edit pages

Pages are Markdown (MDX) files in `content/docs`. The sidebar order is in the `meta.json` files.

The API reference pages are generated from `openapi.json`, which
`scripts/export-openapi.ts` writes from the app's API operations. Don't edit it.

## Run it

From the repo root:

```bash
pnpm exec tsx scripts/export-openapi.ts   # once, and after API changes
cd docs
pnpm install
pnpm dev                                  # http://localhost:3000/docs
```

| Path                        | What                                                |
| --------------------------- | --------------------------------------------------- |
| `content/docs`              | The pages                                           |
| `lib/source.ts`             | Where pages come from: the MDX files and OpenAPI    |
| `lib/layout.shared.tsx`     | Logo, title and links                               |
| `app/global.css`            | Theme and accent color                              |
| `components/api-page.tsx`   | API reference options (code sample languages)       |
