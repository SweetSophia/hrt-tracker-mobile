# Passphrase Lock and Duress Vault Design

**Status:** implemented on `feat/passphrase-duress-vault`; device verification remains blocked (issue #62)
**Date:** 2026-12-07
**Scope:** independent Android library module, plus an optional key-provider seam in `native-storage`

## 1. Why

The app currently protects the SQLCipher database with a random 256-bit key sealed by a
non-exportable Android Keystore key. That protects a lost or powered-off phone, but it does
not provide an app-level secret. Anyone who can unlock the phone can open the app.

Two additional behaviours are requested:

1. An optional passphrase lock. The passphrase unwraps the database key; changing the
   passphrase rewraps the same key instead of re-encrypting the database.
2. A duress passphrase. When it is entered under coercion, the app crypto-shreds the local
   data and recreates an empty database, so the data is gone rather than merely hidden.

The work is packaged as an independent module so the mobile maintainers can decide whether
to wire it into the UI, and so the security-sensitive parts can be tested without the React
app.

## 2. Threat model

### In scope

- A parent, partner, or guardian has physical access to the unlocked phone and demands that
  the app be opened.
- Someone copies the app's private files while the app is closed and tries to recover the
  database key offline.
- The phone is lost or stolen while the app is locked.

### Out of scope

- Malware, a rooted device, a compromised operating system, or an attacker who can read
  process memory while the app is unlocked.
- An attacker who already knows the passphrase or observes it being typed.
- Screenshots, the recent-apps thumbnail, notifications, or accessibility services while
  the app is showing data.
- Rollback of an old database or vault file from a backup. A future version can add a
  monotonic counter, but this module does not claim rollback protection.
- Cloud accounts, exported backups, and share links. The app owns those surfaces; the
  duress wipe target must include them.

## 3. Goals and non-goals

### Goals

- Passphrase-derived key wrapping for the existing 32-byte SQLCipher database key.
- No database re-encryption when the passphrase changes.
- A separate duress passphrase that destroys the vault key and invokes an app-provided wipe
  callback.
- All secret material stays in native Java buffers; the key never enters React state or a
  JavaScript string.
- Stable, versioned on-disk envelope that can be migrated later.
- A small, documented integration seam so the maintainers can opt in.
- Tests that prove an existing database can be upgraded without losing records.

### Non-goals

- Encrypting the APK. APK code is public; only data at rest is protected.
- A decoy vault with fake records. The requested behaviour is disappearance, not deception.
- Post-quantum key exchange. The database payload already uses AES-256-GCM, which retains
  roughly 128-bit security against Grover's algorithm. Public-key authentication and
  transport are separate upstream concerns.
- A full Settings UI in this change. The module is the deliverable; UI wiring is a follow-up.
- Biometrics, device-credential fallback, or automatic lock timing. The host app decides
  those policies.

## 4. Key hierarchy

```
K_db          = 32 random bytes, the SQLCipher raw key
K_kek         = PBKDF2-HMAC-SHA256(NFC(passphrase), salt, 600_000, 32)
K_enc         = HMAC-SHA256(K_kek, "hrt-vault-enc-v1")
K_auth        = HMAC-SHA256(K_kek, "hrt-vault-auth-key-v1")
K_duress      = PBKDF2-HMAC-SHA256(NFC(duressPassphrase), same salt, 600_000, 32)
K_duress_auth = HMAC-SHA256(K_duress, "hrt-vault-auth-key-v1")
WrappedKey    = AES-256-GCM(K_enc, nonce, K_db, AAD = envelope header)
V_normal      = HMAC-SHA256(K_auth, "hrt-vault-auth-v1" || header_base)[0..15]
V_duress      = HMAC-SHA256(K_duress_auth, "hrt-vault-duress-v1" || header_base)[0..15]
```

Passphrases are normalized to Unicode NFC before PBKDF2, in zeroable `char[]` buffers. The AES
key and verifier key are separate labelled subkeys. Unlocking derives a KEK from the entered
passphrase, checks it against both verifier labels, and uses `K_enc` only for decryption.
The database key is random and independent of the passphrase. The passphrase only unwraps
it. The vault does not use Android Keystore in its first version: the passphrase is the
factor, and losing the Keystore key must not make a passphrase-protected database
unrecoverable. A future version can add Keystore as an outer layer without changing the
envelope format.

The SQLCipher database stays encrypted with `K_db`. Enabling the passphrase is therefore a
key-migration operation, not a database rewrite.

## 5. Envelope format

Little-endian is avoided; all integers are big-endian. The file is limited to 4096 bytes.

| Field           | Size | Notes                                                     |
| --------------- | ---- | --------------------------------------------------------- |
| magic           | 8    | ASCII `HRTVLT1\n`                                         |
| version         | 4    | `1`                                                       |
| kdf             | 4    | `1` = PBKDF2-HMAC-SHA256                                  |
| iterations      | 4    | accepted range `100_000..1_000_000`; production `600_000` |
| salt length     | 4    | `32`                                                      |
| salt            | 32   | random per envelope                                       |
| nonce length    | 4    | `12`                                                      |
| nonce           | 12   | random per envelope                                       |
| normal verifier | 16   | HMAC tag                                                  |
| duress verifier | 16   | all zero when no duress passphrase is configured          |
| wrapped length  | 4    | `48`                                                      |
| wrapped key     | 48   | 32-byte key + 16-byte GCM tag                             |

The header is every byte before `wrapped length`. It is the GCM AAD, so changing the KDF
parameters, salt, nonce, or verifiers makes decryption fail. Parsing is strict: unknown
version or KDF, wrong lengths, trailing bytes, an iteration count outside the accepted
range, or a duplicate/oversized field is rejected.

Verifiers are domain-separated HMAC tags, compared with `MessageDigest.isEqual`. They let
the vault distinguish "wrong passphrase" from "duress passphrase" without decrypting the
key. A normal match decrypts; a duress match wipes; neither match is an invalid passphrase.
If both match (only possible if the two passphrases are equal, which `create` rejects), the
normal path wins by checking it first.

## 6. Duress behaviour

`PassphraseVault.unlock` follows this order:

1. Read and parse the envelope.
2. Derive one KEK from the entered passphrase.
3. Compare the normal verifier in constant time. If it matches, decrypt `K_db` and return an
   `UnlockedKey`.
4. Otherwise, if a duress verifier is present, compare it in constant time. If it matches:
   - delete `vault.bin` and any pending vault files, syncing the directory;
   - invoke the app-provided `WipeTarget`;
   - throw `DuressException`.
5. Otherwise throw `InvalidPassphraseException`.

The vault key is deleted before the wipe callback so a crash during the callback still
leaves the database undecryptable. The callback is responsible for deleting the entire
record-store directory (`records.db`, journals, the `initialized` marker, `.lock`, and
leftover `.sealed` files), backups, widget/reminder caches, and any exported copies, then
creating a fresh empty database. Deleting only `records.db` is not enough:
`EncryptedRecordStore` refuses to create a database while the `initialized` marker survives
without `records.db`. The module does not know those paths.

The wipe target is required when a duress passphrase is configured. A factory reset is not
claimed to overwrite every flash page; crypto-shredding the key is the reliable operation.

## 7. In-memory handling

- `UnlockedKey` owns a `byte[]` and returns copies from `copyKey()`.
- `close()` fills the array with zeroes and rejects further copies.
- Key derivation buffers, encoded passphrases, KEKs, and unwrapped keys are zeroed in
  `finally` blocks.
- Java cannot guarantee that the garbage collector has not copied an array, and SQLCipher
  makes its own internal copy of the key. The module minimises copies and documents this
  limit; it does not claim perfect memory erasure.
- Passphrases are `char[]`, never `String`. The module does not zero the caller's array;
  the caller should clear it after use.
- `PassphraseVault` never retains an unlocked key. The `UnlockedKey` handle is owned by the
  caller and is closed when the app locks or closes the database.

## 8. Lifecycle

Android has no reliable "app closed" callback. The host app must choose one of these
policies:

- lock when the app goes to the background, or
- lock on screen-off, or
- lock on task removal/process death.

The module provides `UnlockedKey.close()` and `PassphraseVault` operations, but it cannot
observe Activity lifecycle. If widgets or reminders need data while the app is locked, the
host must either disable them when the passphrase is enabled or maintain a separate
low-sensitivity cache. They must not receive the database key.

The Settings UI, lock screen, auto-lock timeout, and "forgot passphrase" flow are follow-up
work. The module has no UI.

## 9. Integration seam

`native-storage` gains two small public interfaces:

```java
public interface RecordKeyProvider {
    /** Returns a copy of the 32-byte database key. The caller zeroes it. */
    byte[] key() throws Exception;
}

public interface LegacyKeyConsumer {
    void accept(byte[] key) throws Exception;
}
```

`EncryptedRecordStore` gains an overloaded constructor:

```java
public EncryptedRecordStore(Context context, String id, String backend,
                            RecordKeyProvider provider)
```

The existing constructor delegates with `null` and keeps the Keystore behaviour. When a
provider is present:

- `key.sealed` must not exist. A leftover file fails closed with a migration message.
- The provider's 32-byte key is used instead of reading or creating `key.sealed`.
- The provider exposes `isStillConfigured()` and a non-blocking `generation()` token that advances on
  a duress wipe, `disable()` and `destroy()`. `disable()` advances it after verifying the current
  passphrase and before running the consumer, so a concurrent open fails closed even if the consumer
  later fails. The store snapshots the token before resolving the key, rechecks it under the store
  lock, after opening, and after marker creation, and discards only the database/marker artifacts
  created by this open if the token changed.
- All database, marker, schema, SQLCipher-version, and recovery checks remain unchanged.
- The key copy is zeroed in the existing `finally` block, including the post-resolution failure paths.

A one-time migration helper reads the legacy Keystore key, hands a copy to the consumer,
and deletes `key.sealed` only after the consumer returns:

```java
public static void migrateLegacyKey(Context context, String id, String backend,
                                    LegacyKeyConsumer consumer) throws Exception
```

The consumer must be idempotent: if the vault already exists, unlock and verify it, then
return. This handles a crash after the vault write but before `key.sealed` deletion. If the
consumer throws, `key.sealed` is preserved. If `key.sealed` is gone but the vault is also
gone, the store fails closed and surfaces the error rather than creating a new key.

The reverse transition (turning the passphrase off) uses a symmetric helper:

```java
public static void restoreLegacyKey(Context context, String id, String backend,
                                    byte[] key) throws Exception
```

It validates the 32-byte key and writes a new Keystore-sealed `key.sealed` atomically. The
host calls `PassphraseVault.disable` with a consumer that invokes this helper. If the
consumer fails, the vault is kept. If the process dies after `key.sealed` is written but
before the vault is deleted, both exist; the host should prefer the vault and require the
passphrase, then remove the legacy key. This preference must be explicit because a legacy
`key.sealed` alone would bypass the passphrase.

The app adapter implements `RecordKeyProvider` by unlocking the vault, copying the key, and
closing the `UnlockedKey`. The maintainers decide when to call it; no production UI or
Capacitor bridge is changed by this plan.

## 10. Testing strategy

- JVM unit tests for the envelope, KDF, verifiers, duress branch, tamper rejection,
  passphrase change, and zeroisation. These run with `./gradlew :passphrase-lock:test`.
- Android instrumentation tests for the real file store, atomic replacement, directory
  sync, and reopen across instances.
- Storage-qualification integration test:
  1. create a legacy `EncryptedRecordStore`;
  2. write fixture records;
  3. migrate the legacy key into a vault;
  4. reopen with a `RecordKeyProvider`;
  5. assert the records are byte-for-byte equal.
- Duress integration test: trigger the duress passphrase, assert the vault and database are
  deleted, create a new empty database, and assert it has no records.
- Migration failure test: make the consumer throw and assert `key.sealed` is still present.
- Crash-window test: create the vault, leave `key.sealed`, then rerun the idempotent
  migration and assert the key file is removed.

Instrumentation requires an emulator or device. The current workstation has no attached
device; JVM tests can run immediately, and the Android tests run when an AVD is started.

## 11. Risks and open decisions

- Passphrase strength: a short PIN is weak against offline guessing even at 600,000
  iterations. The module should reject empty passphrases; the UI should require a minimum
  length and explain the trade-off.
- PBKDF2 cost on low-end Android devices. 600,000 iterations may take noticeable time;
  benchmark on the minimum supported device before enabling by default.
- No rollback protection. Restoring an old vault and database pair can restore old data.
- No hardware binding. A copied vault file can be attacked offline.
- The duress callback is only as complete as the app's implementation. Backups and caches
  must be included.
- The app must choose a lock lifecycle; widgets/reminders may need to be disabled.
- The independent module does not include a UI or Capacitor bridge in this change.
