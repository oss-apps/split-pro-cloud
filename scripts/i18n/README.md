# Translations

The web app and the phone app reuse the translations of the self-hosted app
([oss-apps/split-pro](https://github.com/oss-apps/split-pro)). Its community translates on
Weblate, and Weblate commits the catalogs to `public/locales/<lng>/*.json` there (ICU message
format). We don't edit those files here; we copy them.

## Update the catalogs

```bash
node scripts/i18n/sync-upstream.mjs --commit <upstream main SHA>   # moves the pin in upstream.json
```

Without `--commit` the sync copies the pinned commit again, so the result is reproducible.
`--report` prints every upstream language's coverage without writing anything.

## What ships

`upstream.json` lists the languages we offer and their names. A language ships when at least
`minCoverage` (80%) of the upstream keys we use are translated; the sync refuses otherwise. "Keys
we use" are the `t('...')` keys in `src/`.

## Strings only the cloud has

English in `src/locales/en/cloud.json`, used as `t('cloud.…')`. Other languages show them in
English; they aren't on Weblate yet.
