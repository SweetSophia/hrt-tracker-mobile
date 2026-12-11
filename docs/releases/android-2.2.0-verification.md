# Android 2.2.0 verification

The signed APK installs as `org.askarys.hrttracker` with version code 22, up from 21 in 2.1.0. It supports Android 7.0 (API 24) and later and targets API 36.

| Artifact                | SHA-256                                                            |
| ----------------------- | ------------------------------------------------------------------ |
| `hrt-tracker-2.2.0.apk` | `4841111b612e299474b3e95bcbeb48a85f317c045e94e4eccc900039ac3e1b3b` |
| Signing certificate     | `6200ccd2efe6120d78b386298729d98d88dd5c4db4acb5c3adb3bf1d8bd2dac5` |

APK Signature Schemes v2 and v3 verified. The signing certificate matches 2.1.0. The APK passed `zipalign -c -P 16 4`, and all four SQLCipher libraries match 2.1.0 byte for byte.

## Signed offline upgrade

On an Android 17 emulator with 16 KiB pages and no active default network, the public 2.1.0 APK accepted a synthetic complete backup through the system file picker. The signed 2.2.0 APK then installed in place. Android reported the same app ID and first installation time, and the synthetic dose, lab result, and medication plan remained visible.
