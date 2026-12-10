# Passphrase vault and duress wipe

This is an optional, app-independent Android library. It wraps the random 32-byte key already used by
SQLCipher. It does not create or re-encrypt the database, and it is not wired into the production app or
Settings in this change. Maintainers can adopt the module without changing the record-store schema.

## Threat model

The vault is designed for:

- a parent, partner or guardian who takes an unlocked phone and demands that the app be opened;
- someone who copies the app's private files and attacks them offline;
- a lost or stolen phone.

It does not defend against malware, root, an unlocked or instrumented process, a known or observed
passphrase, screenshots, notifications, or an attacker who can restore an older database/vault copy.
The APK is public; only the data and key material are protected.

Duress is a **panic wipe**, not a decoy vault. It deletes the vault and calls the host's `WipeTarget` so
the host can delete the database, backups, exports, widget caches and other local copies, then recreate
an empty database. Crypto-shredding the key is the reliable operation. The library makes no claim that
flash storage is physically overwritten.

## Key hierarchy

```
K_db        random 32-byte SQLCipher key
K_kek       PBKDF2-HMAC-SHA256(passphrase, salt, 600_000 iterations, 32 bytes)
K_enc       HMAC-SHA256(K_kek, "hrt-vault-enc-v1")
K_auth      HMAC-SHA256(K_kek, "hrt-vault-auth-key-v1")
K_duress    PBKDF2-HMAC-SHA256(duressPassphrase, same salt/iterations, 32 bytes)
K_duress_auth HMAC-SHA256(K_duress, "hrt-vault-auth-key-v1")
wrapped     AES-256-GCM(K_enc, nonce, K_db, AAD = envelope header)
V_auth      HMAC-SHA256(K_auth,        "hrt-vault-auth-v1"   || header_base)[0..15]
V_duress    HMAC-SHA256(K_duress_auth, "hrt-vault-duress-v1" || header_base)[0..15]
```

`header_base` is the first 72 bytes of the envelope (through the nonce). The AES-GCM AAD is the
104-byte header through both verifiers. Each passphrase has its own KEK derived with the same salt
and iteration count. The AES key and verifier key are separate labelled subkeys, so the same bytes
are never used as both an encryption key and a MAC key. Unlocking derives a KEK from the entered
passphrase, checks it against both domain-separated verifier labels, and uses `K_enc` only for
decryption.

Passphrases are normalized to Unicode NFC before PBKDF2, in zeroable `char[]` buffers. This makes a
canonically equivalent passphrase from a different keyboard or paste path derive the same KEK. The
module does not retain a `String` copy of the passphrase.

Changing a passphrase rewraps the same `K_db` with a fresh salt and nonce. There is no database
re-encryption and no data migration for a passphrase change. The passphrase is never used directly as
the SQLCipher key.

The v1 vault deliberately does **not** use Android Keystore. A lost Keystore alias therefore does not
make passphrase-protected data unrecoverable. The existing `EncryptedRecordStore` Keystore path remains
the default; this module only owns the key when a passphrase lock is enabled.

## Envelope

All integers are big-endian. A v1 envelope is exactly 156 bytes; the file store caps stored files at
4096 bytes.

| Field                                                   |   Size |
| ------------------------------------------------------- | -----: |
| magic `HRTVLT1\n`                                       |      8 |
| version (`1`)                                           |      4 |
| KDF (`1` = PBKDF2-HMAC-SHA256)                          |      4 |
| iterations (100,000..1,000,000; default 600,000)        |      4 |
| salt length (32) + salt                                 | 4 + 32 |
| nonce length (12) + nonce                               | 4 + 12 |
| normal verifier                                         |     16 |
| duress verifier (all zero when absent)                  |     16 |
| wrapped length (48) + wrapped key (32 key + 16 GCM tag) | 4 + 48 |

Parsing is strict: unknown versions/KDFs, out-of-range iterations, bad lengths, trailing bytes and
oversized inputs fail closed. The normal and duress verifiers are compared in constant time.

## API

```java
PassphraseVault vault = new PassphraseVault(context, "records");

// Required before creating a duress passphrase, and on every instance that may unlock
// a duress-configured vault.
vault.setWipeTarget(() -> {
    // Delete the SQLCipher database and every local copy the host owns.
    // Then arrange for an empty database to be created on the next open.
});

// Fresh vault only: create() mints a new random K_db. On an existing install, use
// createWithKey(passphrase, duressPassphrase, currentDatabaseKey) instead (see migration below).
vault.create(passphrase, duressPassphrase);

UnlockedKey unlocked = vault.unlock(passphrase);
byte[] key = unlocked.copyKey();
EncryptedRecordStore store;
try {
    store = new EncryptedRecordStore(context, id, backend, new RecordKeyProvider() {
        @Override
        public byte[] key() {
            return key.clone();
        }

        @Override
        public boolean isStillConfigured() {
            return vault.isConfigured();
        }

        @Override
        public long generation() {
            return PassphraseVault.wipeGeneration();
        }
    });
    store.initialize();
} finally {
    Arrays.fill(key, (byte) 0);
    unlocked.close();
}
// Keep the store open while the UI needs it; close it when locking.
```

The provider must return a fresh copy on every call; the store takes ownership of that array and zeroes it.
The sample above is one-shot: reopening the store after `close()` requires unlocking the vault again rather
than reusing the zeroed array. The store rejects an all-zero provider key. The provider must propagate
`DuressException` and must never return a key after a duress wipe; otherwise the store can create an empty
database under a key whose vault has just been deleted. Override `RecordKeyProvider.isStillConfigured()`
in the adapter (for example `vault::isConfigured`) so the store can abort a first open if the vault
disappeared while the key was being resolved. Also override `RecordKeyProvider.generation()` with
`PassphraseVault::wipeGeneration`; this is a non-blocking process-wide token that advances on a duress
wipe, `disable()` and `destroy()`. `disable()` advances it after verifying the current passphrase and
before running the consumer, so a concurrent open fails closed even if the consumer later fails. The
store rechecks it under its own lock, after opening, and after
marker creation, and deletes only the database/marker artifacts that this open created if the token
changes. A removal that lands after the final check but before `initialize()` returns can still race
the already-open store; the host must treat a duress wipe as destructive regardless of which side won.

`UnlockedKey` owns a native `byte[]`. `copyKey()` returns a copy; `close()` zeroes the owned array and
rejects later copies. The key must never be placed in React state, JavaScript strings, logs or files.
`PassphraseVault` never retains an unlocked key.

`changePassphrase(current, next)` refuses to change a vault that has a duress verifier, unless `current` is
the duress passphrase: like every unlock path, that performs the duress wipe before the change is rejected.
Use `changePassphrase(current, next, duress)` to change both. The three-argument overload refuses to remove
an existing duress passphrase: disable the passphrase lock and recreate the vault if removal is intended.
`verifyKey` also unlocks; passing the duress passphrase performs the wipe and throws `DuressException`.
`disable(current, consumer)` hands a key copy to the consumer and deletes the vault only after the
consumer succeeds. A consumer can restore the default Keystore ownership with
`EncryptedRecordStore.restoreLegacyKey(...)`. If the consumer fails, the vault is kept.
`destroy()` deletes the vault without invoking the wipe target; the database remains encrypted but
becomes unreadable unless a copy of its key is held elsewhere.

## Duress contract

- A non-empty duress passphrase requires a `WipeTarget` at creation.
- On a duress unlock, vault deletion is attempted and the directory is synced first, then the wipe target
  is called once for that unlock attempt, then `DuressException` is thrown. If vault deletion fails, the
  failure is attached to `DuressException` and the target is still called; if the vault itself was not
  deleted, a retry can call the target again. If the vault was deleted but the target failed, the
  passphrase can no longer unlock and the host owns cleanup of the target's artifacts. The exception
  message says the wipe was attempted, not that it completed.
- The host wipe target must remove the entire record-store directory
  `noBackupFilesDir/native-records/<id>/` — `records.db`, any `-journal`, the `initialized` marker,
  `.lock`, and leftover `.sealed` files — plus backups, exports, widget/reminder caches and any copies it
  owns. Do not delete only `records.db`: `EncryptedRecordStore` refuses to create a database while the
  `initialized` marker survives without `records.db`. Create a replacement vault/store only after the
  old directory is gone.
- The host must not silently retry the duress passphrase as a normal passphrase. Close any open store and
  return the UI to a fresh, empty state.
- If the wipe target throws, its exception is attached to `DuressException`; the host must treat the
  wipe as incomplete, inspect the suppressed exceptions, and surface/recover it carefully. A failed
  vault deletion means `vault.bin` may still be present and must be handled explicitly.
- If deletion removed `vault.bin` but left a `.pending-*.vault` orphan, `isConfigured()` is false and
  unlock cannot retry the sweep. After fixing the I/O problem, call `destroy()` once: it sweeps pending
  envelopes even when the live vault is absent. Do not treat that orphan as a usable vault.
- The wipe target and the `disable` consumer run while the instance monitor is held. They may close
  the open record store, but they must not synchronously call into another `PassphraseVault`;
  cross-vault calls can deadlock the two instance monitors. Recreate or open other vaults after the
  duress/disable call returns.
- Do not clear the wipe target while a duress verifier is configured. `close()` clears the target and
  makes the vault instance unusable.

Android has no reliable "app is closing" callback. The host chooses the lock point: background, screen
off, task removal or process death. Widgets and reminders cannot decrypt while the key is gone; disable
or degrade them, or give them a separate low-sensitivity cache that never contains the database key.

## Native-storage migration seam

The default `EncryptedRecordStore(context, id, backend)` behavior is unchanged. The optional provider
constructor is for a passphrase-owned key. It fails closed if any legacy `.sealed` key file is still
present.

```java
EncryptedRecordStore.migrateLegacyKey(context, id, backend, key -> {
    if (vault.isConfigured()) {
        // Interrupted migration: verify that the vault wraps this same key, then return.
        if (!vault.verifyKey(passphrase, key)) {
            throw new IOException("Vault key does not match the legacy key");
        }
        return;
    }
    vault.createWithKey(passphrase, duressPassphrase, key);
});
```

The consumer must durably persist the key before returning; the legacy `key.sealed` file is removed only
after that. If the process dies after the vault write but before the key removal, retry the migration with
an idempotent consumer. If the legacy key is gone and no vault exists, fail closed; do not create a new
identity to bypass the error.

The consumer may throw `DuressException` from `verifyKey`. In that case the vault and database wipe is
already in progress, but `migrateLegacyKey` deliberately preserves `key.sealed` because any consumer
failure could otherwise destroy the only key. The host must catch `DuressException` around the migration
and remove `key.sealed` (or the entire record-store directory); otherwise a failed wipe target can leave
an intact database that the default constructor can still open without the passphrase. `restoreLegacyKey`
is idempotent for this reason: if `key.sealed` already wraps the same key, a retry succeeds instead of
failing on the leftover file.

At startup, prefer the vault whenever it exists and never let a published legacy key bypass it:

```java
if (vault.isConfigured() && EncryptedRecordStore.hasLegacyKey(context, id)) {
    migrateLegacyKey(...); // the verifying consumer above
}
```

If both artifacts remain after an interrupted `disable()`, the app must complete this migration before
opening the store. The default constructor intentionally remains Keystore-only; the app chooses the
provider constructor only after the guard above succeeds.

`EncryptedRecordStore` still validates the database, marker, schema, SQLCipher version and pragmas. The
provider path does not create or recover Keystore key files, and it zeroes its key copy after
initialization.

## Limitations

- PBKDF2 cost helps, but a short numeric PIN remains weak against offline guessing. Prefer a long
  passphrase.
- The vault has no rollback counter. An attacker who can restore an older database and vault copy may
  roll data back.
- There is no hardware binding or attestation in v1. A copied vault can be attacked offline.
- Creation serialization is process-local. Do not run multiple app processes against the same vault
  id; Android normally keeps the app in one process.
- Java GC, SQLCipher and the Android runtime may retain copies that cannot be reliably zeroed. The
  module minimizes copies and zeroes the buffers it owns, but makes no perfect-erasure claim.
- AES-256-GCM confidentiality is already about 128-bit against Grover's algorithm; this module does not
  add ML-KEM or make the local database "post-quantum" beyond that symmetric margin. Upstream ML-DSA
  work is device-authentication signing, not local record encryption.

## Tests

```sh
cd android
./gradlew :passphrase-lock:testDebugUnitTest
./gradlew :passphrase-lock:connectedDebugAndroidTest   # requires a device/emulator
./gradlew -PstorageQualification :app:connectedStorageQualificationAndroidTest
```

JVM tests cover PBKDF2 vectors, strict envelope parsing, tampering, passphrase changes and the duress
flow. Instrumentation covers the real file store. The storage-qualification migration tests live in
`android/app/src/storageQualificationTest` and require the dedicated qualification build/device.
