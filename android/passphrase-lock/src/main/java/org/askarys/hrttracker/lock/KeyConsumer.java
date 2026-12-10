package org.askarys.hrttracker.lock;

public interface KeyConsumer {
    /**
     * Receives a copy of the 32-byte database key. The caller zeroes the array after this method
     * returns. The implementation must durably persist the key (for example fsync plus atomic
     * rename) before returning; the vault is deleted immediately afterwards. The consumer runs
     * while the vault instance monitor is held, so it must not synchronously call into another
     * {@link PassphraseVault}; cross-vault calls can deadlock the two instance monitors.
     */
    void accept(byte[] key) throws Exception;
}
