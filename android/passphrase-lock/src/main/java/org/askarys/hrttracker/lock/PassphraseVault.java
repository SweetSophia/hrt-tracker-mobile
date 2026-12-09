package org.askarys.hrttracker.lock;

import android.content.Context;

import java.io.IOException;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.concurrent.atomic.AtomicLong;

public final class PassphraseVault implements AutoCloseable {
    private static final Object MUTATION_LOCK = new Object();
    private static final AtomicLong WIPE_GENERATION = new AtomicLong();

    private static final PassphraseNormalizer IDENTITY =
            value -> Arrays.copyOf(value, value.length);

    private final VaultStore store;
    private final Kdf kdf;
    private final RandomSource random;
    private final int iterations;
    private final PassphraseNormalizer normalizer;
    private WipeTarget wipeTarget;
    private boolean closed;

    public PassphraseVault(Context context, String id) {
        this(new FileVaultStore(context, id), new Pbkdf2Sha256(), new SecureRandomSource(),
                VaultEnvelope.DEFAULT_ITERATIONS, new NfcPassphraseNormalizer());
    }

    PassphraseVault(VaultStore store, Kdf kdf, RandomSource random, int iterations) {
        this(store, kdf, random, iterations, IDENTITY);
    }

    PassphraseVault(
            VaultStore store,
            Kdf kdf,
            RandomSource random,
            int iterations,
            PassphraseNormalizer normalizer) {
        this.store = store;
        this.kdf = kdf;
        this.random = random;
        this.iterations = iterations;
        this.normalizer = normalizer == null ? IDENTITY : normalizer;
    }

    public synchronized boolean isConfigured() {
        try {
            return store.exists();
        } catch (IOException error) {
            // Fail closed: an unreadable directory must not make the host choose the legacy
            // Keystore path and open a database whose vault still exists.
            return true;
        }
    }

    /**
     * Returns a process-wide, non-blocking token that advances whenever any vault removes its key
     * ownership: a duress wipe, {@link #disable(char[], KeyConsumer)}, or {@link #destroy()}.
     * Record-store adapters expose this through {@code RecordKeyProvider.generation()} so an open
     * that races a destructive change can fail closed without taking the vault monitor.
     */
    public static long wipeGeneration() {
        return WIPE_GENERATION.get();
    }

    public synchronized void setWipeTarget(WipeTarget target) {
        this.wipeTarget = target;
    }

    public void create(char[] passphrase, char[] duress) throws VaultException {
        byte[] databaseKey = new byte[VaultEnvelope.KEY_LENGTH];
        try {
            random.nextBytes(databaseKey);
            createWithKey(passphrase, duress, databaseKey);
        } finally {
            zero(databaseKey);
        }
    }

    public synchronized void createWithKey(char[] passphrase, char[] duress, byte[] databaseKey)
            throws VaultException {
        synchronized (MUTATION_LOCK) {
            ensureOpen();
            try {
                if (store.exists()) {
                    throw new VaultException("Vault is already configured");
                }
            } catch (IOException error) {
                throw new VaultException("Unable to inspect vault", error);
            }
            requirePassphrase(passphrase);
            if (databaseKey == null || databaseKey.length != VaultEnvelope.KEY_LENGTH) {
                throw new VaultException("Database key must be 32 bytes");
            }
            requireWipeTargetForDuress(duress);

            byte[] envelope = null;
            char[] normalizedPassphrase = null;
            char[] normalizedDuress = null;
            try {
                normalizedPassphrase = normalize(passphrase);
                if (duress != null && duress.length > 0) {
                    normalizedDuress = normalize(duress);
                }
                envelope = VaultEnvelope.seal(
                        normalizedPassphrase, normalizedDuress, databaseKey, kdf, random, iterations);
                store.write(envelope);
            } catch (GeneralSecurityException error) {
                throw new VaultException("Unable to create vault", error);
            } catch (IOException error) {
                throw new VaultException("Unable to store vault", error);
            } finally {
                zero(envelope);
                zero(normalizedPassphrase);
                zero(normalizedDuress);
            }
        }
    }

    public synchronized UnlockedKey unlock(char[] passphrase) throws VaultException {
        ensureOpen();
        if (passphrase == null || passphrase.length == 0) {
            throw new InvalidPassphraseException();
        }
        byte[] envelope = null;
        char[] normalizedPassphrase = null;
        long generation = WIPE_GENERATION.get();
        try {
            envelope = store.read();
            if (envelope == null) {
                throw new VaultException("Vault is not configured");
            }
            if (VaultEnvelope.hasDuress(envelope) && wipeTarget == null) {
                throw new VaultException("Duress wipe target not configured");
            }
            normalizedPassphrase = normalize(passphrase);
            VaultEnvelope.OpenResult result =
                    VaultEnvelope.open(normalizedPassphrase, envelope, kdf);
            if (result.duress) {
                throw wipeForDuress();
            }
            if (result.key == null) {
                throw new VaultException("Vault did not return a database key");
            }
            if (generation != WIPE_GENERATION.get()) {
                zero(result.key);
                throw new VaultException("Vault changed during unlock");
            }
            return new UnlockedKey(result.key);
        } catch (InvalidPassphraseException error) {
            throw error;
        } catch (VaultException error) {
            throw error;
        } catch (GeneralSecurityException error) {
            throw new VaultException("Unable to unlock vault", error);
        } catch (IOException error) {
            throw new VaultException("Unable to read vault", error);
        } finally {
            zero(envelope);
            zero(normalizedPassphrase);
        }
    }

    /**
     * Verifies that the passphrase unlocks the same 32-byte database key. Useful when a migration
     * finds an existing vault and must not remove the legacy key on a mismatch. Like {@link
     * #unlock(char[])}, a duress passphrase performs the wipe and throws {@link DuressException}.
     */
    public synchronized boolean verifyKey(char[] passphrase, byte[] databaseKey) throws VaultException {
        try (UnlockedKey unlocked = unlock(passphrase)) {
            // Unlock first: a duress passphrase must still wipe when the key argument is invalid.
            if (databaseKey == null || databaseKey.length != VaultEnvelope.KEY_LENGTH) {
                throw new VaultException("Database key must be 32 bytes");
            }
            byte[] copy = unlocked.copyKey();
            try {
                return MessageDigest.isEqual(copy, databaseKey);
            } finally {
                zero(copy);
            }
        }
    }

    public void changePassphrase(char[] current, char[] next) throws VaultException {
        changePassphrase(current, next, null);
    }

    /**
     * Changes both passphrases. If the vault already has a duress passphrase, {@code duress}
     * must be non-empty; this method refuses to remove duress implicitly. {@code current} is
     * always unlocked first, so entering the duress passphrase still performs the wipe.
     */
    public synchronized void changePassphrase(char[] current, char[] next, char[] duress)
            throws VaultException {
        UnlockedKey unlocked = null;
        byte[] key = null;
        byte[] original = null;
        byte[] existing = null;
        byte[] envelope = null;
        char[] normalizedNext = null;
        char[] normalizedDuress = null;
        try {
            ensureOpen();
            original = store.read();
            if (original == null) {
                throw new VaultException("Vault is not configured");
            }
            // Unlock outside the mutation lock: the duress path may call the host wipe target.
            // The envelope is compared again before writing, so a concurrent change wins safely.
            unlocked = unlock(current);
            key = unlocked.copyKey();
            requirePassphrase(next);

            synchronized (MUTATION_LOCK) {
                ensureOpen();
                existing = store.read();
                if (existing == null || !Arrays.equals(existing, original)) {
                    throw new VaultException("Vault changed during passphrase change");
                }
                if (VaultEnvelope.hasDuress(existing) && (duress == null || duress.length == 0)) {
                    throw new VaultException(
                            "Duress passphrase cannot be removed by changePassphrase; disable and recreate the vault");
                }
                requireWipeTargetForDuress(duress);
                normalizedNext = normalize(next);
                if (duress != null && duress.length > 0) {
                    normalizedDuress = normalize(duress);
                }
                envelope = VaultEnvelope.seal(
                        normalizedNext, normalizedDuress, key, kdf, random, iterations);
                store.write(envelope);
            }
        } catch (InvalidPassphraseException error) {
            throw error;
        } catch (GeneralSecurityException error) {
            throw new VaultException("Unable to change passphrase", error);
        } catch (IOException error) {
            throw new VaultException("Unable to store vault", error);
        } finally {
            zero(key);
            zero(original);
            zero(existing);
            zero(envelope);
            zero(normalizedNext);
            zero(normalizedDuress);
            if (unlocked != null) {
                unlocked.close();
            }
        }
    }

    /**
     * Hands a copy of the database key to {@code consumer}, then deletes the vault. The consumer
     * must durably persist the key before returning; the vault is kept if it throws. The generation
     * token advances after the current passphrase is verified and before the consumer runs, so a
     * concurrent provider-backed open is refused even if the consumer later fails. The consumer
     * runs while this instance's monitor is held, so it must not synchronously call another
     * {@link PassphraseVault}.
     */
    public synchronized void disable(char[] current, KeyConsumer consumer) throws VaultException {
        ensureOpen();
        requirePassphrase(current);

        UnlockedKey unlocked = null;
        byte[] key = null;
        try {
            unlocked = unlock(current);
            key = unlocked.copyKey();
            // Unlock first: a duress passphrase must still wipe when the consumer is invalid.
            if (consumer == null) {
                throw new VaultException("Key consumer is required");
            }
            // Disable is destructive from this point: make provider-backed opens fail closed even
            // while a slow consumer is still persisting the key.
            WIPE_GENERATION.incrementAndGet();
            try {
                consumer.accept(key);
            } catch (Exception error) {
                throw new VaultException("Key consumer failed", error);
            }
            synchronized (MUTATION_LOCK) {
                try {
                    if (!store.exists()) {
                        throw new VaultException("Vault was removed during disable");
                    }
                    store.delete();
                } catch (IOException error) {
                    throw new VaultException("Unable to remove vault", error);
                }
            }
        } finally {
            zero(key);
            if (unlocked != null) {
                unlocked.close();
            }
        }
    }

    /**
     * Removes the vault and advances the generation. Deletion also sweeps crash-left pending
     * envelopes even when the live vault is already absent, so this is the retry route after a
     * failed duress/disable deletion.
     */
    public synchronized void destroy() throws VaultException {
        ensureOpen();
        WIPE_GENERATION.incrementAndGet();
        synchronized (MUTATION_LOCK) {
            try {
                store.delete();
            } catch (IOException error) {
                throw new VaultException("Unable to remove vault", error);
            }
        }
    }

    @Override
    public synchronized void close() {
        closed = true;
        wipeTarget = null;
    }

    private DuressException wipeForDuress() {
        DuressException result = new DuressException();
        // Publish the destructive change before deleting so a store resolving a key can fail closed.
        WIPE_GENERATION.incrementAndGet();
        // Serialize deletion with create/change/disable writes. Release the mutation lock before
        // calling the host callback. The callback may close the store, but must not synchronously
        // call into another PassphraseVault while this instance monitor is held.
        synchronized (MUTATION_LOCK) {
            try {
                store.delete();
            } catch (IOException error) {
                result.addSuppressed(error);
            }
        }
        if (wipeTarget != null) {
            try {
                wipeTarget.wipe();
            } catch (Exception | LinkageError error) {
                result.addSuppressed(error);
            }
        }
        return result;
    }

    private void ensureOpen() {
        if (closed) {
            throw new IllegalStateException("Vault is closed");
        }
    }

    private char[] normalize(char[] passphrase) throws GeneralSecurityException {
        return normalizer.normalize(passphrase);
    }

    private void requireWipeTargetForDuress(char[] duress) throws VaultException {
        if (duress != null && duress.length > 0 && wipeTarget == null) {
            throw new VaultException("Duress passphrase requires a wipe target");
        }
    }

    private static void requirePassphrase(char[] passphrase) throws VaultException {
        if (passphrase == null || passphrase.length == 0) {
            throw new VaultException("Passphrase is required");
        }
    }

    private static void zero(byte[] value) {
        if (value != null) {
            Arrays.fill(value, (byte) 0);
        }
    }

    private static void zero(char[] value) {
        if (value != null) {
            Arrays.fill(value, '\0');
        }
    }
}
