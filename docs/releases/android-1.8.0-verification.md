# Android 1.8.0 verification

The signed APK for `org.askarys.hrttracker` advances the version code from 16 to 17. It requires Android 7.0 (API 24) or later and targets API 36.

| Artifact                | SHA-256                                                            |
| ----------------------- | ------------------------------------------------------------------ |
| `hrt-tracker-1.8.0.apk` | `75c4b4ab75a596c0801de9c4b1ba9b6a98d9b474de01cdd37e43f8abb84bb959` |
| Signing certificate     | `6200ccd2efe6120d78b386298729d98d88dd5c4db4acb5c3adb3bf1d8bd2dac5` |

`apksigner` verified the APK with the same signing certificate as public 1.7.1. The APK passed `zipalign -c -P 16 4`.

All four packaged SQLCipher libraries match the public 1.7.1 APK byte for byte. Their ELF load segments are aligned for 16 KiB pages.

## Signed offline upgrade

The public 1.7.1 APK was installed on an Android 17 (API 37) emulator with 16 KiB pages and no active default network. After adding a synthetic dose and lab result, the signed 1.8.0 APK installed in place. The numeric Android app ID and first installation time matched across the upgrade. Both records were present after a cold launch.

On 1.8.0, we exported a complete backup through Android's file picker, removed the synthetic lab result, and restored it from that file. We saved a new dose and lab result, then confirmed that both were present after a force-stop and cold launch. Android listed both widget providers for the release package. The emulator remained offline throughout.

## Automated checks

Vitest passed 2,081 tests with four expected failures and 20 skips. All six Android release metadata tests passed, including the version increase and APK checksum match.
