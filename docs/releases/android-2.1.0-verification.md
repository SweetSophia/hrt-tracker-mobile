# Android 2.1.0 verification

The APK installs as `org.askarys.hrttracker` with version code 21, up from 20 in 2.0.2. It supports Android 7.0 (API 24) and later and targets API 36.

| Artifact                | SHA-256                                                            |
| ----------------------- | ------------------------------------------------------------------ |
| `hrt-tracker-2.1.0.apk` | `58bb0407c6aa93ce6704f0e6ea79e2ba4f037abbeaad9712a971f801cc86e8af` |
| Signing certificate     | `6200ccd2efe6120d78b386298729d98d88dd5c4db4acb5c3adb3bf1d8bd2dac5` |

APK Signature Schemes v2 and v3 verified with the same certificate as the public 2.0.2 APK. The signed APK passed `zipalign -c -P 16 4`. Its four SQLCipher libraries match the public 2.0.2 APK byte for byte and have 16 KiB ELF segment alignment.

## Signed offline upgrade

The public 2.0.2 APK was installed on an Android 17 emulator with 16 KiB pages and no active default network. The signed 2.1.0 APK installed in place. Android reported the same app ID and first installation time, and the synthetic dose, lab result, and daily medication plan remained visible.

The complete backup exported through Android's file picker included the dose, lab result, and plan. After deleting the synthetic lab result, restoring the backup through the file picker recovered it. The restored result was still visible after a cold launch. A new synthetic dose and lab result saved on 2.1.0 also survived a cold launch.

## Automated checks

The Node 22.23.5 suite reported 2,278 passes, four expected failures, and 21 skips. All 282 mobile Chromium tests, nine upstream-policy checks, and 55 Android host unit tests passed. App and mobile-test type checks, version consistency, lint, formatting for the release files, and the Android release build passed.
