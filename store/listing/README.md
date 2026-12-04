# Microsoft Store listing as code

Every release (Bump & Release, Publish to Microsoft Store) sends this folder to the Store
with the package, through the Microsoft Store submission API
(`scripts/store/store-submit.js`). Edit the listing here, not in Partner Center.

```
store/listing/
  store.json                 languages, media slots, fallback language, submission name prefix
  certification-notes.txt    "Notes for certification", sent with every submission
  <lang>/listing.json        texts of one Store language (20, store.json "languages")
  <lang>/media/...           that language's own media (optional, see Fallback)
```

`store.json` `languages` must match the `<Resource Language>` entries of
`src-tauri/AppxManifest.xml` and the interface languages of `src/i18n.ts`: the tests check
both. Adding an interface language means adding it in the three places, with its
`listing.json`.

## listing.json

| Key | Store field | Limit (checked offline) |
|---|---|---|
| `title` | Product name | must be the reserved name, `PDF Rider`. Only sent for a language outside the MSIX: the 20 package languages take the name from the manifest (setting it as well makes the submission fail after commit) |
| `shortDescription` | Short description | 1000 characters (advised under 270) |
| `description` | Description | array of lines joined with a line break; 10000 characters |
| `features` | Product features | 20 items, 120 characters each (the Partner Center form) |
| `keywords` | Search terms | 7 terms, 30 characters each, 21 words in all |
| `screenshotCaptions` | Screenshot captions | one per screenshot, in the order of `store.json`; 200 characters |
| `trailerTitle` | Trailer title | 255 characters |

"What's new" (1500 characters) is not in these files: it comes from the release notes of the
tag being published (GitHub release body). The Markdown is turned into plain text (bullets
`•`, no `by @user in <PR>`, no conventional-commit prefix, no "Full Changelog"). A language
can have its own text with a block in the release notes (edit the release body before the
Store step runs, or rerun Publish to Microsoft Store after editing it):

```markdown
<!-- store-whats-new:fr-fr -->
* Aperçu avant impression, avec les vraies marges de l'imprimante
<!-- /store-whats-new -->
```

Without release notes, the current "What's new" of each language is kept.

## Media and fallback

`store.json` lists the media slots (paths relative to `<lang>/media/`): 7 screenshots
(`Screenshot`, 1366x768 to 3840x2160 PNG), the 1:1 box art (`StoreLogoSquare`, 1080 or 2160),
the 2:3 poster art (`StoreLogo9x16`, 720x1080 or 1440x2160), the 1:1 app tile icon (`Icon`,
300x300), the 16:9 super hero art (`PromotionalArt16x9`, 1920x1080 or 3840x2160) and a trailer
(`trailer/trailer.mp4`, 1920x1080, with `trailer/thumbnail.png`, 1920x1080).

**Fallback**: for each slot, a language uses its own file when `<lang>/media/<path>` exists,
otherwise the `en-us` one. The upload zip holds each file once, shared by every language that
falls back to it (the way Microsoft's StoreBroker does it). Today:

- `en-us`: every slot, English interface (Store kit, `marketing/store-submission/en/`).
- `fr-fr`: its own screenshots, box art, poster art and trailer (French interface,
  `marketing/store-submission/fr/`); the tile icon and super hero art, identical in both
  languages, come from `en-us`.
- the 18 other languages: English media by fallback; texts translated from the English
  listing, **to be proofread by native speakers**.

The `en-us` and `fr-fr` texts follow the Store kit (`store-listing.txt`, `fiche-store.txt`);
its "What's new" section is not copied, since it comes from the release notes.
A `<lang>/media/PLACEHOLDER.md` file marks placeholder media: the dry run warns while it exists.

## Check offline

```bash
node scripts/store/store-submit.js --dry-run [--msix file.msix] [--release-notes notes.md] [--out dir]
npm test   # scripts/store/__tests__/
```

The dry run prints the submission summary, the zip content and "What's new", checks every
limit and image size, and with `--out` writes `payload.json`, `summary.json` and `upload.zip`.

## What a release does in the Store

1. reads the app; a pending submission is handled first:
   - a draft or failed submission created by this pipeline (its certification notes end with
     the `[pdf-rider-ci]` line) is deleted;
   - any other draft (one made in Partner Center, or by `msstore publish`) stops the run with
     a message; rerun Publish to Microsoft Store with `replace_pending` to let it delete that
     draft;
   - a submission in progress (commit, pre-processing, certification, publishing) stops the
     run: the Store allows one pending submission and that one cannot be replaced. Rerun
     Publish to Microsoft Store with the tag once it is published.
2. creates a submission (a copy of the last published one), replaces the package, the texts,
   screenshots, logos, hero art and trailers of the 20 languages, and the certification notes.
   Other fields (properties, pricing, age ratings, Xbox images, listings in other languages)
   stay as they are;
3. updates the submission, uploads the zip, commits, and polls until it reaches certification
   (30 minutes at most: past the commit the Store carries on by itself; a commit still
   pending at that point fails the step). A `CommitFailed` prints the Store's
   errors, and for the opaque `InvalidState` the known causes.

The listing languages are lower case (`en-us`): the API rejects `en-US`.
