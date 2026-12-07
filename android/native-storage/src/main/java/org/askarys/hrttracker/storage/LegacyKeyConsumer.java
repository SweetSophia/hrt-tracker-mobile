package org.askarys.hrttracker.storage;

/** Receives a copy of the legacy Keystore-sealed database key during a one-time migration. */
public interface LegacyKeyConsumer {
    /**
     * Consumes a copy of the 32-byte key. The caller zeroes the array after this method returns.
     * The implementation must durably persist the key (for example fsync plus atomic rename)
     * before returning, because the legacy key file is removed immediately afterwards. It must be
     * idempotent when the destination vault already exists: verify the supplied key matches the
     * existing vault, then return.
     */
    void accept(byte[] key) throws Exception;
}
