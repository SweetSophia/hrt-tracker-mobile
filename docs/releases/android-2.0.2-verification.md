# Android 2.0.2 verification

The APK installs as `org.askarys.hrttracker` with version code 20, up from 19 in 2.0.1. It supports Android 7.0 (API 24) and later and targets API 36.

| Artifact                | SHA-256                                                            |
| ----------------------- | ------------------------------------------------------------------ |
| `hrt-tracker-2.0.2.apk` | `9c6c652567c96434108da1f6309c7a39e725769e9504b07731268dba043bb8c1` |
| Signing certificate     | `6200ccd2efe6120d78b386298729d98d88dd5c4db4acb5c3adb3bf1d8bd2dac5` |

APK Signature Schemes v2 and v3 verified with the public 2.0.1 signing certificate. The signed APK passed `zipalign -c -P 16 4`. Its four SQLCipher libraries match the public 2.0.1 APK byte for byte.

## Updater compatibility

All 55 Android updater instrumentation tests passed on a dedicated Android 17 emulator. The two new rename regressions failed with the 2.0.1 updater and passed with this change. They covered release discovery, tagged metadata and direct APK download using the renamed repository's canonical URLs. The suite also asserted the URL of the actual catalog request and checked release-page validation, same-repository asset matching, CDN redirect restrictions and digest verification. The rename was simulated in the tests.

Anonymous requests to the pinned repository ID returned GitHub's published release list and tagged metadata for 2.0.1. The signed 2.0.2 candidate also checked the live catalog from About and reported it was up to date while 2.0.1 was still the latest public release.

## Signed offline upgrade

The public 2.0.1 APK was installed on the Android 17 emulator with 16 KiB pages and no default network. After importing a synthetic backup, the signed 2.0.2 APK installed in place. Android reported the same app ID and first installation time. The visible dose and lab records matched after a cold launch. A complete backup exported through the system file picker preserved the synthetic dose, lab and plan IDs in both tracker modes. Replacing from that backup succeeded, and the lab entry remained after a second cold launch.

## Automated checks

The Node 22.23.5 suite reported 2,215 passes, four expected failures, and 20 skips. All nine upstream-policy checks and 55 Android unit tests passed. Both TypeScript checks, version consistency, formatting, and the Android release build passed.
