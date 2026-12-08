# Android 2.0.1 verification

The candidate was built from public `main` at `634829ca`, plus the Android version bump to `2.0.1` and version code `19`. It installs as `org.askarys.hrttracker` and supports Android 7.0 (API 24) and later. Its target is API 36.

| Artifact                | SHA-256                                                            |
| ----------------------- | ------------------------------------------------------------------ |
| `hrt-tracker-2.0.1.apk` | `6cf118cf1c6e86cab3d76a1139b6399f775a4167cd17bfdc7a175da4701828f1` |
| Signing certificate     | `6200ccd2efe6120d78b386298729d98d88dd5c4db4acb5c3adb3bf1d8bd2dac5` |

APK Signature Schemes v2 and v3 verified with the public 2.0.0 signing certificate. The signed APK passed `zipalign -c -P 16 4`.
The four packaged SQLCipher libraries match the public 2.0.0 APK byte for byte.

## Signed offline upgrade

The published 2.0.0 APK was installed on an Android 17 (API 37) emulator with 16 KiB pages and no default network. After seeding synthetic data through the system file picker, 2.0.1 installed in place. Android reported the same app ID and first installation time. After a cold launch, all 15 synthetic dose entries and three lab results matched the previous install. The complete backup exported through the system file picker contained the same dose and lab IDs and both medication plan entries. Replacing from that backup succeeded, and all three lab entries were present after another cold launch.

The maintainer also reported that the hormone widget worked on their Android device after installing the 2.0.1 candidate.

## Automated checks

The Node 22.23.5 suite reported 2,215 passes, four expected failures, and 20 skips. All nine upstream-policy checks, 55 Android unit tests, and 12 Android hormone widget instrumentation tests passed. The widget tests covered small changes treated as flat and larger increases and decreases. Both TypeScript checks, the web version consistency check, and the Android release build passed. GitHub CI passed typecheck and build and Browser E2E on source commit `634829ca`.
