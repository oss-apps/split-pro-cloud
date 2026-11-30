# Translations

Two kinds of translation, kept apart so neither overwrites the other:

| What                                                                   | Where                                                                              | Who edits it                                 |
| ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | -------------------------------------------- |
| The self-hosted app's catalogs, translated by its community on Weblate | `public/locales/<lng>/{common,categories}.json`                                    | Nobody here: `sync-upstream.mjs` copies them |
| Our English (the source of truth for our wording)                      | web `src/locales/en/cloud.json`, app `mobile/src/i18n/locales/en.json`             | Us                                           |
| Which of our strings reuse an upstream translation                     | web `src/locales/upstream-map.json`, app `mobile/scripts/i18n/upstream-map.json`   | Us                                           |
| Our translations of everything else                                    | web `src/locales/<lng>/cloud.json`, app `mobile/src/i18n/locales/cloud/<lng>.json` | Us, reviewed by native speakers              |
| Our translations that no one has reviewed yet                          | web `src/locales/drafted.json`, app `mobile/src/i18n/locales/cloud/drafted.json`   | Reviewers remove keys once checked           |
| What the web loads, one file per language                              | `public/locales/<lng>/web.json`                                                    | Generated                                    |
| The app's upstream-derived catalogs, and their imports                 | `mobile/src/i18n/locales/upstream/<lng>.json`, `mobile/src/i18n/generated.ts`      | Generated                                    |

## Update from upstream

```bash
node scripts/i18n/sync-upstream.mjs --commit <upstream main SHA>   # moves the pin in upstream.json
node scripts/i18n/generate.mjs                                     # rebuilds the generated files
```

Without `--commit` the sync copies the pinned commit again, so the result is reproducible.
`--report` prints every upstream language's coverage without writing anything. A language ships
when at least `minCoverage` (80%) of the upstream keys we reuse are translated; the sync refuses
otherwise. Languages and their names are in `upstream.json`.

## How a language is put together

`generate.mjs` takes, for each of our English keys:

1. our own translation from `cloud.json`, if there is one (it always wins), else
2. the upstream translation named in `upstream-map.json`, if that language has one.

The web gets one merged file per language; the app merges `upstream/<lng>.json` and
`cloud/<lng>.json` at runtime. The app uses i18next syntax (`{{name}}`, `_one`/`_other` keys), so
its upstream strings are converted, and its plurals need each language's own forms (e.g. Polish
`_one`, `_few`, `_many`, `_other`; `plural: true` in its map).

A map entry is an upstream key, or `{ key, select?, vars?, literals?, approx? }`: `select` keeps
one branch of an ICU `select` (`{ "actor": "other" }`), `vars` renames upstream variables or
`<tag/>`s to ours, and `approx` says our English is worded differently but means the same.
Without `approx` the English must match. A mapping is only used where it means the same thing:
our English never changes to fit upstream's.

The generator fails (and `--check`, run by the tests, fails) when a language is missing any
English key, when a translation's placeholders or plural variables differ from English, or when
a message isn't valid ICU. So a language can't ship half done, and a raw key never shows.

## Adding or changing a string

1. Add it to our English and use `t('key')`. Web: ICU (`{name}`, `{count, plural, …}`,
   self-closing `<tag/>` for components passed to `<Trans>`). App: i18next (`{{name}}`,
   `_one`/`_other`).
2. If upstream has a string that means the same, add it to the map.
3. Otherwise add a translation to every language's cloud file and list the key under that
   language in `drafted.json`.
4. `node scripts/i18n/generate.mjs`

## Reviewing drafts

Drafted strings were written by us, not by native speakers. To review a language, go through
the keys listed for it in `drafted.json`, fix the text in that language's cloud file, remove
the reviewed keys from `drafted.json`, and run `generate.mjs`. Changing the English of a key
means its translations need another look: put the key back into `drafted.json` for every language.

The marketing site and blog are English only and don't use any of this.
