# Passphrase Lock and Duress Vault Implementation Plan

**Status (2026-12-07):** implemented and committed; JVM, lint, build and qualification APK checks pass. Android instrumentation is compiled but not run because no device/emulator is available; see issue #62. The checkboxes below are the original execution checklist and are left for the device-verification follow-up.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add an optional passphrase lock that wraps the existing SQLCipher database key, plus a duress passphrase that crypto-shreds local data, as an independent Android module with a tested migration seam.

**Architecture:** A new `android/passphrase-lock` library stores a versioned AES-256-GCM envelope in `noBackupFilesDir`. The envelope wraps a random 32-byte database key with a PBKDF2-HMAC-SHA256 key-encryption key. A second verifier identifies the duress passphrase; that path deletes the envelope and invokes an app-supplied `WipeTarget`. `native-storage` gains an optional `RecordKeyProvider` and a one-time legacy-key migration helper, so an existing database can be reopened with the vault key without re-encrypting it.

**Tech Stack:** Java 17, Android Gradle Plugin 8.13.0, minSdk 24, compileSdk 36, JUnit 4.13.2, AndroidX Test, SQLCipher 4.17.0, Gradle wrapper in `android/`.

**Spec:** `docs/superpowers/specs/2026-12-07-passphrase-duress-vault-design.md`

## Global Constraints

- Do not change the database schema, `PRAGMA user_version`, SQLCipher version, journal mode, synchronous mode, or foreign-key settings.
- Do not store passphrases or keys in React state, JavaScript strings, logs, filenames, or plaintext files.
- Use `char[]` for passphrases and `byte[]` for keys. Zero every derived key, encoded passphrase, and temporary key buffer in `finally`.
- Use `MessageDigest.isEqual` for verifier comparison. Never use `Arrays.equals` for secrets.
- Reject unknown envelope versions, unknown KDF ids, iteration counts outside `100_000..1_000_000`, truncated input, trailing bytes, and envelopes over 4096 bytes.
- The module must not depend on Capacitor, React, SQLCipher, or app code.
- The existing Keystore path must remain the default. A `RecordKeyProvider` is opt-in.
- A vault with a duress passphrase must have a `WipeTarget`; `create` fails otherwise.
- The `WipeTarget` is supplied by the app. The module never guesses database or backup paths.
- Do not add a Settings UI, Capacitor bridge, or production wiring in this plan.
- Keep the existing `EncryptedRecordStore` recovery, marker, corruption-evidence, and `StoreGuard` behaviour.
- Run Prettier only for Markdown if needed; Java follows the existing four-space Android style.
- No destructive reset API is added to `native-storage`. `migrateLegacyKey` only removes `key.sealed` after the consumer succeeds.

## Review Focus

- **Wrong passphrase vs duress passphrase:** a normal typo must throw `InvalidPassphraseException` without deleting anything; the duress passphrase must delete the vault and call `WipeTarget` once for that attempt (a retry after a failed vault delete may call it again). Tests: `wrongPassphraseDoesNotWipe`, `duressDeletesVaultAndCallsWipe`.
- **Tampered envelope:** flipping any header byte, ciphertext byte, verifier byte, length, or version must fail closed. Tests: `tamperedHeaderRejected`, `tamperedCiphertextRejected`, `truncatedEnvelopeRejected`, `unknownVersionRejected`.
- **Upgrade data loss:** an existing database must survive migration to a provider key byte-for-byte, and a failed consumer must leave `key.sealed` in place. Tests: `upgradePreservesRecords`, `migrationFailureKeepsLegacyKey`.
- **Crash between vault write and key deletion:** rerunning migration must verify the existing vault and remove `key.sealed` without creating a second key. Test: `crashWindowRetryDeletesLegacyKey`.
- **Key lifetime:** after `UnlockedKey.close()`, `copyKey()` must fail and the array must be zeroed; a provider key must be zeroed by `EncryptedRecordStore`. Tests: `unlockedKeyZeroizesAndRejectsCopyAfterClose`, provider-key test in `PassphraseMigrationTest`.

---

### Task 1: Scaffold the independent module and file store

**Files:**

- Create: `android/passphrase-lock/build.gradle`
- Modify: `android/settings.gradle`
- Create: `android/passphrase-lock/src/main/AndroidManifest.xml`
- Create: `android/passphrase-lock/src/main/java/org/askarys/hrttracker/lock/VaultStore.java`
- Create: `android/passphrase-lock/src/main/java/org/askarys/hrttracker/lock/VaultId.java`
- Create: `android/passphrase-lock/src/main/java/org/askarys/hrttracker/lock/AtomicFiles.java`
- Create: `android/passphrase-lock/src/main/java/org/askarys/hrttracker/lock/FileVaultStore.java`
- Test: `android/passphrase-lock/src/androidTest/java/org/askarys/hrttracker/lock/FileVaultStoreTest.java`
- Test: `android/passphrase-lock/src/test/java/org/askarys/hrttracker/lock/VaultIdTest.java`

**Interfaces:**

- Produces:
  - `interface VaultStore { byte[] read() throws IOException; void write(byte[] value) throws IOException; void delete() throws IOException; boolean exists(); }`
  - `final class VaultId { static String validate(String id); }`
  - `final class FileVaultStore implements VaultStore`, package-private, constructor `FileVaultStore(Context context, String id)`.
  - `final class AtomicFiles`, package-private static `replace(File file, byte[] value)`, `remove(File file)`, `syncDirectory(File dir)`, `read(File file, int maximum)`.

- [ ] **Step 1: Write the failing JVM id-validation test**

```java
package org.askarys.hrttracker.lock;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertThrows;
import org.junit.Test;

public class VaultIdTest {
    @Test public void rejectsTraversalId() {
        assertThrows(IllegalArgumentException.class, () -> VaultId.validate("../records"));
    }

    @Test public void acceptsDocumentedId() {
        assertEquals("native-records_v1", VaultId.validate("native-records_v1"));
    }
}
```

- [ ] **Step 2: Run the test and verify it fails**

Run: `cd android && ./gradlew :passphrase-lock:testDebugUnitTest --tests org.askarys.hrttracker.lock.VaultIdTest`
Expected: FAIL because the module and class do not exist.

- [ ] **Step 3: Create the module and minimal file store**

`android/passphrase-lock/build.gradle`:

```gradle
apply plugin: 'com.android.library'

android {
    namespace 'org.askarys.hrttracker.lock'
    compileSdk rootProject.ext.compileSdkVersion
    defaultConfig {
        minSdk rootProject.ext.minSdkVersion
        testInstrumentationRunner "androidx.test.runner.AndroidJUnitRunner"
    }
    compileOptions {
        sourceCompatibility JavaVersion.VERSION_17
        targetCompatibility JavaVersion.VERSION_17
    }
}

dependencies {
    testImplementation "junit:junit:$junitVersion"
    androidTestImplementation "androidx.test.ext:junit:$androidxJunitVersion"
}
```

Add `include ':passphrase-lock'` next to `:native-storage` in `android/settings.gradle`.

`VaultStore` is the small storage boundary. `VaultId.validate` accepts
`[A-Za-z0-9_-]{1,80}` and throws `IllegalArgumentException` otherwise. `FileVaultStore`
uses `VaultId.validate`, stores `noBackupFilesDir/passphrase-vault/<id>/vault.bin`, reads at
most 4096 bytes, writes through `AtomicFiles.replace`, and deletes `vault.bin` plus any
`.pending-*.vault` files. `AtomicFiles` mirrors the durable-write pattern in
`native-storage/DurableFiles.java`: write a temp file, `FileDescriptor.sync()`, `Os.rename`,
then `Os.fsync` the directory. `delete` syncs the directory after removal. `exists()` is
`vaultFile.isFile()`.

- [ ] **Step 4: Run the JVM test and verify it passes**

Run: `cd android && ./gradlew :passphrase-lock:testDebugUnitTest --tests org.askarys.hrttracker.lock.VaultIdTest`
Expected: PASS.

- [ ] **Step 5: Write the instrumentation test for the real file store**

```java
package org.askarys.hrttracker.lock;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import android.content.Context;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.util.UUID;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public class FileVaultStoreTest {
    @Test public void writeReadDeleteRoundTrip() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        FileVaultStore store = new FileVaultStore(context, "test-" + UUID.randomUUID());
        byte[] value = new byte[] {1, 2, 3, 4};
        store.write(value);
        assertTrue(store.exists());
        assertArrayEquals(value, store.read());
        store.delete();
        assertFalse(store.exists());
    }
}
```

Add a reopen case that creates a second `FileVaultStore` with the same id and reads the
same bytes, and a pending-file case that writes two times and asserts the first bytes are
gone.

- [ ] **Step 6: Run instrumentation on an emulator**

Run: `cd android && ./gradlew :passphrase-lock:connectedDebugAndroidTest`
Expected: PASS. If `adb devices` is empty, start an AVD first and record the device name in
the task log. Do not mark this step complete without a device run.

- [ ] **Step 7: Commit**

```bash
git add android/settings.gradle android/passphrase-lock
git commit -m "feat(lock): scaffold passphrase vault module"
```

---

### Task 2: Add PBKDF2 and the versioned envelope

**Files:**

- Create: `android/passphrase-lock/src/main/java/org/askarys/hrttracker/lock/Kdf.java`
- Create: `android/passphrase-lock/src/main/java/org/askarys/hrttracker/lock/Pbkdf2Sha256.java`
- Create: `android/passphrase-lock/src/main/java/org/askarys/hrttracker/lock/RandomSource.java`
- Create: `android/passphrase-lock/src/main/java/org/askarys/hrttracker/lock/SecureRandomSource.java`
- Create: `android/passphrase-lock/src/main/java/org/askarys/hrttracker/lock/VaultEnvelope.java`
- Create: `android/passphrase-lock/src/main/java/org/askarys/hrttracker/lock/VaultException.java`
- Create: `android/passphrase-lock/src/main/java/org/askarys/hrttracker/lock/InvalidPassphraseException.java`
- Test: `android/passphrase-lock/src/test/java/org/askarys/hrttracker/lock/Pbkdf2Sha256Test.java`
- Test: `android/passphrase-lock/src/test/java/org/askarys/hrttracker/lock/VaultEnvelopeTest.java`
- Test helper: `android/passphrase-lock/src/test/java/org/askarys/hrttracker/lock/FixedRandom.java`

**Interfaces:**

- Produces:
  - `interface Kdf { byte[] derive(char[] passphrase, byte[] salt, int iterations, int length) throws GeneralSecurityException; }`
  - `final class Pbkdf2Sha256 implements Kdf`
  - `interface RandomSource { void nextBytes(byte[] target); }`
  - `final class SecureRandomSource implements RandomSource`
  - `final class VaultEnvelope` with package-private
    `static byte[] seal(char[] passphrase, char[] duressPassphrase, byte[] databaseKey, Kdf kdf, RandomSource random, int iterations) throws GeneralSecurityException`
    and
    `static OpenResult open(char[] passphrase, byte[] envelope, Kdf kdf) throws GeneralSecurityException, InvalidPassphraseException`
  - `static final class OpenResult { final byte[] key; final boolean duress; final int iterations; }`
- Constants: `MAGIC = {'H','R','T','V','L','T','1','\n'}`, `VERSION = 1`, `KDF_PBKDF2_SHA256 = 1`, `DEFAULT_ITERATIONS = 600_000`, `MIN_ITERATIONS = 100_000`, `MAX_ITERATIONS = 1_000_000`, `SALT_BYTES = 32`, `NONCE_BYTES = 12`, `KEY_BYTES = 32`, `TAG_BYTES = 16`, `VERIFIER_BYTES = 16`, `MAX_ENVELOPE_BYTES = 4096`.

- [ ] **Step 1: Write the failing PBKDF2 tests**

```java
package org.askarys.hrttracker.lock;

import static org.junit.Assert.assertArrayEquals;
import java.nio.charset.StandardCharsets;
import org.junit.Test;

public class Pbkdf2Sha256Test {
    @Test public void matchesKnownVectorForOneIteration() throws Exception {
        byte[] out = new Pbkdf2Sha256().derive(
            "password".toCharArray(), "salt".getBytes(StandardCharsets.UTF_8), 1, 32);
        assertArrayEquals(hex("120fb6cffcf8b32c43e7225256c4f837a86548c92ccc35480805987cb70be17b"), out);
    }

    @Test public void matchesKnownVectorForTwoIterations() throws Exception {
        byte[] out = new Pbkdf2Sha256().derive(
            "password".toCharArray(), "salt".getBytes(StandardCharsets.UTF_8), 2, 32);
        assertArrayEquals(hex("ae4d0c95af6b46d32d0adff928f06dd02a303f8ef3c251dfd6e2d85a95474c43"), out);
    }
}
```

Add a Unicode vector by comparing against Python:
`hashlib.pbkdf2_hmac('sha256', 'päss🔐'.encode(), b'0123456789abcdef', 3, 32).hex()`.

- [ ] **Step 2: Run and verify failure**

Run: `cd android && ./gradlew :passphrase-lock:testDebugUnitTest --tests org.askarys.hrttracker.lock.Pbkdf2Sha256Test`
Expected: FAIL because `Pbkdf2Sha256` does not exist.

- [ ] **Step 3: Implement PBKDF2-HMAC-SHA256 manually**

Use `Mac.getInstance("HmacSHA256")` and `SecretKeySpec` so minSdk 24 works. Convert the
passphrase with `CharsetEncoder`/`CharBuffer`/`ByteBuffer`, not `new String(...)`; zero the
encoded bytes and block buffers in `finally`. Implement the standard PBKDF2 block loop with
big-endian block index and XOR accumulation. Validate `iterations >= 1`, `length > 0`.

- [ ] **Step 4: Run PBKDF2 tests and verify they pass**

Run: `cd android && ./gradlew :passphrase-lock:testDebugUnitTest --tests org.askarys.hrttracker.lock.Pbkdf2Sha256Test`
Expected: PASS for all vectors.

- [ ] **Step 5: Write the failing envelope tests**

```java
package org.askarys.hrttracker.lock;

import static org.junit.Assert.*;
import org.junit.Test;

public class VaultEnvelopeTest {
    @Test public void roundTripReturnsSameKey() throws Exception {
        byte[] key = new byte[32];
        byte[] sealed = VaultEnvelope.seal("correct horse".toCharArray(), null, key,
            new Pbkdf2Sha256(), new FixedRandom(new byte[] {7}), 100_000);
        VaultEnvelope.OpenResult opened = VaultEnvelope.open("correct horse".toCharArray(), sealed,
            new Pbkdf2Sha256());
        assertArrayEquals(key, opened.key);
        assertFalse(opened.duress);
    }

    @Test public void wrongPassphraseRejected() throws Exception {
        byte[] sealed = VaultEnvelope.seal("correct horse".toCharArray(), null, new byte[32],
            new Pbkdf2Sha256(), new FixedRandom(new byte[] {7}), 100_000);
        assertThrows(InvalidPassphraseException.class, () ->
            VaultEnvelope.open("wrong".toCharArray(), sealed, new Pbkdf2Sha256()));
    }

    @Test public void duressPassphraseReportsDuress() throws Exception {
        byte[] sealed = VaultEnvelope.seal("correct horse".toCharArray(), "open the door".toCharArray(),
            new byte[32], new Pbkdf2Sha256(), new FixedRandom(new byte[] {7}), 100_000);
        VaultEnvelope.OpenResult opened = VaultEnvelope.open("open the door".toCharArray(), sealed,
            new Pbkdf2Sha256());
        assertTrue(opened.duress);
        assertNull(opened.key);
    }
}
```

Add tests that flip bytes at offsets 0, 8, 12, 16, 48, 80, and the last byte; truncate at
each field boundary; append one trailing byte; change version to 2; change KDF to 2; set
iterations to 99_999 and 1_000_001; and assert `VaultException` or
`InvalidPassphraseException` as appropriate. Add a test that a duress verifier is all zero
when no duress passphrase is configured.

- [ ] **Step 6: Run and verify failure**

Run: `cd android && ./gradlew :passphrase-lock:testDebugUnitTest --tests org.askarys.hrttracker.lock.VaultEnvelopeTest`
Expected: FAIL because `VaultEnvelope` does not exist.

- [ ] **Step 7: Implement the envelope**

Use a `ByteBuffer` in big-endian order with the exact field layout from the spec. Build the
header base through the nonce, derive the KEK, compute the normal and duress verifier tags
with `HmacSHA256` and the labels `hrt-vault-auth-v1` and `hrt-vault-duress-v1`, append the
verifiers to form the full header, then AES-256-GCM encrypt the 32-byte key with the full
header as AAD. Write the full header, a 4-byte wrapped length (`48`), and the wrapped key.

On open, parse strictly, recompute both verifiers against the header base, compare with
`MessageDigest.isEqual`, and only then attempt GCM decryption for the normal path. Reject
duress + wrap combinations that do not match the field sizes. Zero the KEK and any
temporary buffers in `finally`; `OpenResult` owns the unwrapped key.

- [ ] **Step 8: Run envelope tests and verify they pass**

Run: `cd android && ./gradlew :passphrase-lock:testDebugUnitTest --tests org.askarys.hrttracker.lock.VaultEnvelopeTest`
Expected: PASS.

- [ ] **Step 9: Commit**

```bash
git add android/passphrase-lock
git commit -m "feat(lock): add PBKDF2 and versioned vault envelope"
```

---

### Task 3: Implement the vault API, duress flow, and key lifetime

**Files:**

- Create: `android/passphrase-lock/src/main/java/org/askarys/hrttracker/lock/UnlockedKey.java`
- Create: `android/passphrase-lock/src/main/java/org/askarys/hrttracker/lock/WipeTarget.java`
- Create: `android/passphrase-lock/src/main/java/org/askarys/hrttracker/lock/KeyConsumer.java`
- Create: `android/passphrase-lock/src/main/java/org/askarys/hrttracker/lock/DuressException.java`
- Create: `android/passphrase-lock/src/main/java/org/askarys/hrttracker/lock/PassphraseVault.java`
- Test: `android/passphrase-lock/src/test/java/org/askarys/hrttracker/lock/MemoryVaultStore.java`
- Test: `android/passphrase-lock/src/test/java/org/askarys/hrttracker/lock/PassphraseVaultTest.java`

**Interfaces:**

- Produces:
  - `final class UnlockedKey implements AutoCloseable { byte[] copyKey(); boolean isClosed(); void close(); }`
  - `interface WipeTarget { void wipe() throws Exception; }`
  - `interface KeyConsumer { void accept(byte[] key) throws Exception; }`
  - `final class DuressException extends VaultException`
  - `final class PassphraseVault` with public `PassphraseVault(Context context, String id)`, `boolean isConfigured()`, `void setWipeTarget(WipeTarget target)`, `void create(char[] passphrase, char[] duressPassphrase)`, `void createWithKey(char[] passphrase, char[] duressPassphrase, byte[] databaseKey)`, `UnlockedKey unlock(char[] passphrase)`, `void changePassphrase(char[] currentPassphrase, char[] newPassphrase)`, `void disable(char[] currentPassphrase, KeyConsumer consumer)`, `void destroy()`, `void close()`.
  - Package-private constructor `PassphraseVault(VaultStore store, Kdf kdf, RandomSource random, int iterations)` for fast JVM tests.

- [ ] **Step 1: Write the failing vault tests**

```java
package org.askarys.hrttracker.lock;

import static org.junit.Assert.*;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.Test;

public class PassphraseVaultTest {
    private PassphraseVault vault(MemoryVaultStore store) {
        return new PassphraseVault(store, new Pbkdf2Sha256(), new FixedRandom(new byte[] {9}), 100_000);
    }

    @Test public void createThenUnlockReturnsKey() throws Exception {
        MemoryVaultStore store = new MemoryVaultStore();
        PassphraseVault vault = vault(store);
        vault.create("correct horse".toCharArray(), null);
        try (UnlockedKey key = vault.unlock("correct horse".toCharArray())) {
            assertEquals(32, key.copyKey().length);
        }
    }

    @Test public void duressDeletesVaultAndCallsWipe() throws Exception {
        MemoryVaultStore store = new MemoryVaultStore();
        AtomicInteger wipes = new AtomicInteger();
        PassphraseVault vault = vault(store);
        vault.setWipeTarget(wipes::incrementAndGet);
        vault.create("correct horse".toCharArray(), "open the door".toCharArray());
        assertThrows(DuressException.class, () -> vault.unlock("open the door".toCharArray()));
        assertEquals(1, wipes.get());
        assertFalse(store.exists());
    }

    @Test public void wrongPassphraseDoesNotWipe() throws Exception {
        MemoryVaultStore store = new MemoryVaultStore();
        AtomicInteger wipes = new AtomicInteger();
        PassphraseVault vault = vault(store);
        vault.setWipeTarget(wipes::incrementAndGet);
        vault.create("correct horse".toCharArray(), "open the door".toCharArray());
        assertThrows(InvalidPassphraseException.class, () -> vault.unlock("wrong".toCharArray()));
        assertEquals(0, wipes.get());
        assertTrue(store.exists());
    }
}
```

Add tests:
`createWithKeyPreservesExistingKey`, `changePassphraseKeepsKeyAndInvalidatesOld`,
`disableHandsKeyToConsumerAndDeletesVault`, `disableKeepsVaultWhenConsumerFails`,
`destroyDeletesVault`, `unlockedKeyZeroizesAndRejectsCopyAfterClose`,
`rejectsEmptyPassphrase`, `rejectsEqualNormalAndDuress`, `createRejectsExistingVault`,
`duressRequiresWipeTarget`, `isConfiguredReflectsStore`.

- [ ] **Step 2: Run and verify failure**

Run: `cd android && ./gradlew :passphrase-lock:testDebugUnitTest --tests org.askarys.hrttracker.lock.PassphraseVaultTest`
Expected: FAIL because the API classes do not exist.

- [ ] **Step 3: Implement `UnlockedKey`**

Hold a `byte[]`, reject `copyKey()` after close, and zero with `Arrays.fill` in
`close()`. Make `close()` idempotent and `synchronized`. Do not use a finalizer.

- [ ] **Step 4: Implement `PassphraseVault`**

`create` and `createWithKey` reject an existing store, require a non-empty passphrase,
reject `duressPassphrase` equal to the normal passphrase, and require a `WipeTarget` when
duress is non-empty. `create` generates 32 random bytes; `createWithKey` copies and
validates exactly 32 bytes. Both seal through `VaultEnvelope.seal` and write atomically.

`unlock` reads the store, calls `VaultEnvelope.open`, and on duress deletes the store first,
invokes the wipe target, and throws `DuressException`. On normal, return a new
`UnlockedKey`. `changePassphrase` unlocks with the current passphrase, reseals the same key
with a fresh salt/nonce, and writes; the old envelope remains on write failure.
`disable` unlocks, passes a zeroed-after-callback key copy to the consumer, and deletes the
vault only after the consumer returns. `destroy` deletes the store without a wipe.

- [ ] **Step 5: Run vault tests and verify they pass**

Run: `cd android && ./gradlew :passphrase-lock:testDebugUnitTest --tests org.askarys.hrttracker.lock.PassphraseVaultTest`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add android/passphrase-lock
git commit -m "feat(lock): add passphrase vault and duress flow"
```

---

### Task 4: Add the native-storage key-provider seam and migration helper

**Files:**

- Create: `android/native-storage/src/main/java/org/askarys/hrttracker/storage/RecordKeyProvider.java`
- Create: `android/native-storage/src/main/java/org/askarys/hrttracker/storage/LegacyKeyConsumer.java`
- Modify: `android/native-storage/src/main/java/org/askarys/hrttracker/storage/EncryptedRecordStore.java`
- Test: `android/app/src/storageQualificationTest/java/org/askarys/hrttracker/storage/PassphraseMigrationTest.java`

**Interfaces:**

- Consumes: `PassphraseVault`, `UnlockedKey`, `WipeTarget` from `org.askarys.hrttracker.lock`.
- Produces:
  - `interface RecordKeyProvider { byte[] key() throws Exception; }`
  - `interface LegacyKeyConsumer { void accept(byte[] key) throws Exception; }`
  - `EncryptedRecordStore(Context context, String id, String backend, RecordKeyProvider provider)`
  - `static void EncryptedRecordStore.migrateLegacyKey(Context context, String id, String backend, LegacyKeyConsumer consumer) throws Exception`
  - `static void EncryptedRecordStore.restoreLegacyKey(Context context, String id, String backend, byte[] key) throws Exception`

- [ ] **Step 1: Write the failing migration test**

```java
package org.askarys.hrttracker.storage;

import static org.junit.Assert.*;
import android.content.Context;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.File;
import java.util.Collections;
import java.util.UUID;
import org.askarys.hrttracker.lock.PassphraseVault;
import org.askarys.hrttracker.lock.UnlockedKey;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public class PassphraseMigrationTest {
    @Test public void upgradePreservesRecords() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        String id = "test-" + UUID.randomUUID();
        String backend = "offline";
        File root = new File(context.getNoBackupFilesDir(), "native-records/" + id);
        EncryptedRecordStore legacy = new EncryptedRecordStore(context, id, backend);
        legacy.initialize();
        legacy.commit(Collections.singletonList(new RecordProtocol.Change(
            "records:v1:[\"offline\",\"local\"]", 0,
            Collections.singletonMap("hrt-events", "{\"mg\":2}"), Collections.emptyList())));
        legacy.close();

        PassphraseVault vault = new PassphraseVault(context, id);
        EncryptedRecordStore.migrateLegacyKey(context, id, backend,
            key -> vault.createWithKey("correct horse".toCharArray(), null, key));
        assertFalse(new File(root, "key.sealed").exists());

        EncryptedRecordStore reopened = new EncryptedRecordStore(context, id, backend, () -> {
            try (UnlockedKey key = vault.unlock("correct horse".toCharArray())) {
                return key.copyKey();
            }
        });
        reopened.initialize();
        assertEquals("{\"mg\":2}", reopened.read("records:v1:[\"offline\",\"local\"]")
            .entries.get("hrt-events"));
        reopened.close();
    }
}
```

Add `migrationFailureKeepsLegacyKey` where the consumer throws and asserts `key.sealed`
still exists; add `crashWindowRetryDeletesLegacyKey` where a first consumer creates the
vault and then returns, then a second migration call verifies the existing vault and
deletes the key; add `duressWipesDatabaseAndRecreatesEmpty` with a `WipeTarget` that deletes
`root`, then recreates a new vault and store and asserts an empty snapshot; add
`disableRestoresLegacyKey` where `vault.disable(passphrase, key ->
EncryptedRecordStore.restoreLegacyKey(context, id, backend, key))` removes the vault, writes
`key.sealed`, and the default `EncryptedRecordStore` reopens and reads the fixture record.

- [ ] **Step 2: Run and verify failure**

Run:
`cd android && ./gradlew -PstorageQualification :app:assembleStorageQualification :app:assembleStorageQualificationAndroidTest`
Expected: compilation failure because the provider constructor and migration helper do not
exist.

- [ ] **Step 3: Add the interfaces and overloaded constructor**

Add the two interfaces in `org.askarys.hrttracker.storage`. Add
`private final RecordKeyProvider keyProvider`; the existing constructor delegates to the new
one with `null`. In `initialize()`:

- change the missing-key artifact check to
  `if (keyProvider == null && !keyFile.exists() && !unpublished)`;
- when `keyProvider != null`, reject any published (non-`.pending-`) name ending in
  `.sealed` with `IOException("Legacy key still present; complete migrateLegacyKey first")`;
  check this before resolving the provider so a skipped startup guard cannot trigger a duress
  wipe;
- skip `recoverUnpublishedKey`, `KeystoreEnvelope`, and key-file creation;
- set `key = keyProvider.key()` and require exactly 32 bytes, rejecting an all-zero key;
- clean stale `.pending-*.sealed` files only after the database opens successfully;
- keep the existing `finally` zeroing of `key` and `rawKey`.

- [ ] **Step 4: Add `migrateLegacyKey`**

Implement the static helper exactly as described in the design: validate arguments, compute
`identity` and `root` with `StoreGuard.id`, read and open `key.sealed` with
`KeystoreEnvelope` and the backend-bound AAD under `StoreGuard.with`, then release the store
lock before calling the consumer (the consumer may call `disable`/`restoreLegacyKey` in the
opposite lock order). Pass a copy to the consumer, zero both copies in `finally`, reacquire
`StoreGuard.with`, verify `key.sealed` is byte-for-byte unchanged, and call
`DurableFiles.remove(keyFile)` only after that check succeeds. If the consumer throws or the
key file changed, leave it in place. Document that the consumer must verify an existing vault
before creating a new one.

Implement `restoreLegacyKey` symmetrically: validate a 32-byte key, run inside
`StoreGuard.with`, require `key.sealed` absent, seal with `KeystoreEnvelope.seal(key,
keyIdentity, true)`, and write atomically with `DurableFiles.replace`. This is the reverse
of migration and is used by `PassphraseVault.disable`. If both `key.sealed` and the vault
exist after a crash, the host must prefer the vault and remove the legacy key.

- [ ] **Step 5: Wire the module into the qualification build**

In `android/app/build.gradle`, inside the `if (project.hasProperty('storageQualification'))`
block add:

```gradle
storageQualificationImplementation project(':passphrase-lock')
androidTestImplementation project(':passphrase-lock')
```

Do not add the module to normal `implementation` or `offlineBeta` in this task.

- [ ] **Step 6: Run the migration tests on an emulator**

Run:
`cd android && ./gradlew -PstorageQualification :app:connectedStorageQualificationAndroidTest --tests org.askarys.hrttracker.storage.PassphraseMigrationTest`
Expected: PASS. If no device is attached, run the JVM module tests and record the blocked
instrumentation step; do not claim the migration is verified without the device run.

- [ ] **Step 7: Commit**

```bash
git add android/native-storage android/app/build.gradle android/app/src/storageQualificationTest
git commit -m "feat(storage): support passphrase-wrapped record keys"
```

---

### Task 5: Document integration and run the full verification

**Files:**

- Create: `android/passphrase-lock/README.md`
- Modify: `docs/superpowers/specs/2026-12-07-passphrase-duress-vault-design.md` only if implementation changed a decision.

- [ ] **Step 1: Write the module README**

Cover: threat model, key hierarchy, envelope layout, public API, duress contract, lifecycle
warning for widgets/reminders, migration sample with `migrateLegacyKey`, and the fact that
the module is not wired into Settings or the APK by default. Include the exact test commands.

- [ ] **Step 2: Run the JVM tests**

Run: `cd android && ./gradlew :passphrase-lock:test`
Expected: PASS, with the PBKDF2, envelope, and vault suites reported.

- [ ] **Step 3: Run the existing native-storage unit/instrumentation baseline**

Run:
`cd android && ./gradlew -PstorageQualification :app:connectedStorageQualificationAndroidTest`
Expected: existing storage qualification tests plus `PassphraseMigrationTest` pass. If no
device is attached, report the exact blocker and do not mark it complete.

- [ ] **Step 4: Run formatting/lint for the new module**

Run: `cd android && ./gradlew :passphrase-lock:lintDebug`
Expected: no new errors. Java code follows the existing Android style; do not run a
repo-wide formatter that rewrites unrelated files.

- [ ] **Step 5: Verify the branch diff**

Run: `git --no-pager diff --stat main...HEAD` and `git --no-pager diff --check`.
Expected: only the module, the two native-storage interfaces, the `EncryptedRecordStore`
seam, the qualification test, the plan/spec, and the README.

- [ ] **Step 6: Commit**

```bash
git add android/passphrase-lock/README.md docs/superpowers
git commit -m "docs(lock): document passphrase vault integration"
```

---

## Self-Review

- **Spec coverage:** envelope format, KDF, duress, zeroisation, file store, migration seam,
  crash windows, and tests each have a task. The UI, Capacitor bridge, lifecycle policy, and
  backup wipe implementation are explicitly non-goals.
- **Type consistency:** `RecordKeyProvider.key()`, `LegacyKeyConsumer.accept(byte[])`,
  `UnlockedKey.copyKey()`, `VaultEnvelope.OpenResult.key/duress/iterations`, and
  `PassphraseVault` signatures are used consistently above.
- **No hidden code:** the plan gives signatures, field layouts, exact test assertions, and
  commands. It does not leave "handle edge cases" steps.
- **Review focus:** the five failure modes have named tests in the owning tasks.
- **Proportion:** the plan is longer than the spec because the spec is a security boundary;
  the code snippets are limited to tests and public signatures.
