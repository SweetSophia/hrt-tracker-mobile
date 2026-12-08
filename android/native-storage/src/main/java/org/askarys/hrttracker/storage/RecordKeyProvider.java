package org.askarys.hrttracker.storage;

/** Supplies the 32-byte database key while a passphrase vault is the key owner. */
public interface RecordKeyProvider {
    /**
     * Returns a copy of the database key. The store takes ownership of the returned array and
     * zeroes it after opening the database. The provider must return exactly 32 bytes.
     */
    byte[] key() throws Exception;

    /**
     * Returns false when the key owner was wiped or otherwise changed while {@link #key()} was
     * resolving. The store checks this after key resolution and refuses to create a new database.
     * The default exists for simple test providers; a passphrase adapter should override it, for
     * example with {@code vault::isConfigured}.
     */
    default boolean isStillConfigured() {
        return true;
    }

    /**
     * Returns a non-blocking generation token for key-owner removal. A passphrase adapter should
     * return {@code PassphraseVault.wipeGeneration()}; the token advances on a duress wipe,
     * {@code disable()} and {@code destroy()}. The store snapshots it before {@link #key()} and
     * checks it under the store lock, so a destructive change that lands between the configuration
     * check and the first database open cannot be missed. The default exists for simple test
     * providers. Implementations must not acquire the vault monitor or block.
     */
    default long generation() {
        return 0L;
    }
}
