# Android 2.0.0 verification

The APK installs as `org.askarys.hrttracker` with version code 18, up from 17 in 1.8.0. Its launcher label is MiaoTracker in English and 喵值 in Chinese. The minimum Android version is 7.0 (API 24), and the target is API 36.

| Artifact                | SHA-256                                                            |
| ----------------------- | ------------------------------------------------------------------ |
| `hrt-tracker-2.0.0.apk` | `35cee5b335fba584381ef5ec90b53975836503a27ba22b5c83954ed3ccacd3f3` |
| Signing certificate     | `6200ccd2efe6120d78b386298729d98d88dd5c4db4acb5c3adb3bf1d8bd2dac5` |

APK Signature Schemes v2 and v3 verified with the same signing certificate as public 1.8.0. The APK passed `zipalign -c -P 16 4`. Its four SQLCipher libraries match the public 1.8.0 APK byte for byte.

## Signed offline upgrade

The public 1.8.0 APK was installed on an Android 17 (API 37) emulator with 16 KiB pages and no default network. After importing synthetic records, the signed 2.0.0 APK installed in place. The numeric Android app ID and first installation time matched across the upgrade. History and Labs showed the seeded records after a cold launch.

The Android file picker saved a complete backup containing 15 synthetic doses, three lab results, and two plan entries. After deleting one lab result, a normal merge retained the newer deletion. Replacing from the complete backup restored the lab, and it was present after a force-stop and relaunch.

After re-signing with the legacy import fix, the final APK installed in place on the same offline emulator. Importing a legacy file containing only testosterone records preserved the 15 active-mode doses and the existing estradiol lab readings. A Quick Log widget logged a synthetic dose with one tap and showed Undo and Edit in English and Simplified Chinese. Undo returned the tile to its ready state.

## Automated checks

The Node 22.23.5 unit suite passed 2,142 tests, including the legacy replace import, release metadata, and version increase checks. Four tests recorded expected failures and 20 were skipped by configuration. Chromium passed 11 web and 54 mobile regressions on the release candidate, covering appearance, patch logging, Quick Log, widgets, shared History, and offline boundaries. The web and Android builds, lint, and both TypeScript checks passed.
