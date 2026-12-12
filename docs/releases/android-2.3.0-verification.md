# Android 2.3.0 verification

The signed APK installs as `org.askarys.hrttracker` with version code 23, up from 22 in 2.2.0. It supports Android 7.0 (API 24) and later and targets API 36.

| Artifact                | SHA-256                                                            |
| ----------------------- | ------------------------------------------------------------------ |
| `hrt-tracker-2.3.0.apk` | `bee6df457938bc72b98bb9dd6ed5f340eb1c83b0be824e136a1c22a0940d4786` |
| Signing certificate     | `6200ccd2efe6120d78b386298729d98d88dd5c4db4acb5c3adb3bf1d8bd2dac5` |

The APK passed v2 and v3 signature verification and `zipalign -c -P 16 4`. The certificate and all four SQLCipher libraries match 2.2.0. The APK includes all 40 Help screenshots.

## Android installer handoff

On an Android 16 emulator, a synthetic APK signed for the test app went through the system save picker, the prompt to allow installs from this source, and Android’s **Update** confirmation. Cancelling and returning to MiaoTracker left the APK in Downloads. All 56 native updater tests and eight browser updater tests passed.

## Signed offline upgrade

On an Android 17 emulator with 16 KiB pages and no active default network, the public 2.2.0 APK imported a synthetic complete backup through the file picker. The signed 2.3.0 APK installed in place and opened after a force-stop. Android reported the same numeric app ID and first installation time. Two synthetic dose records and two synthetic lab results remained visible. The **Add past doses** Help article and its first screenshot opened offline.
