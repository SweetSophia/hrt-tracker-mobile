# Report fonts

The PDF report embeds a font, because a report that reaches a clinician has to show the app's
language. The standard PDF fonts cannot: they are Latin-only.

These are subsets of the Noto fonts, cut down to the characters each language's report can
actually draw. A full CJK font is several megabytes; a subset is a few tens of kilobytes, which
is what keeps a report small enough to send.

## What is here

| File                   | Family       | Languages          |
| ---------------------- | ------------ | ------------------ |
| `NotoSans-Latin.ttf`   | Noto Sans    | en, de, tr, ru, uk |
| `NotoSansSC-zh.ttf`    | Noto Sans SC | zh                 |
| `NotoSansTC-zh-TW.ttf` | Noto Sans TC | zh-TW              |
| `NotoSansHK-yue.ttf`   | Noto Sans HK | yue                |
| `NotoSansJP-ja.ttf`    | Noto Sans JP | ja                 |
| `NotoSansKR-ko.ttf`    | Noto Sans KR | ko                 |

`manifest.json` records the upstream commit, the characters each subset covers, and the size and
digest of each file.

## Licence

The Noto fonts are under the SIL Open Font License 1.1. The Latin subset uses
`LICENSE.txt`. The five CJK subsets share the copyright and Reserved Font Name
declaration in `LICENSE-CJK.txt`. The builder checks each pinned upstream licence
and packs distinct CJK licences with their family names if they ever diverge.
Both licence files and the third-party notice go in `public/licenses/` for the web
and Android builds.

## Rebuilding

After a translation changes, the fonts have to be cut again, or the report draws boxes where the
new wording is. With Node 22 and the dependencies installed, run:

    python3 -m pip install -r src/reports/fonts/requirements.txt
    python3 src/reports/fonts/build-fonts.py

The upstream fonts and licences are cached under `node_modules/.cache/report-fonts/<commit>/`.
Changing the source commit fetches new inputs. `npm ci` recreates `node_modules` and clears
the default cache. For a cache that survives dependency installs, pass a directory outside
`node_modules`.

    python3 src/reports/fonts/build-fonts.py --cache ../report-fonts-cache

The test `tests/reportsPdf.test.ts` fails when the shipped subsets no longer cover the report's
wording.
