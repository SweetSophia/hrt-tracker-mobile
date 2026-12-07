package org.askarys.hrttracker.lock;

import java.util.Arrays;

public final class UnlockedKey implements AutoCloseable {
    private byte[] key;

    UnlockedKey(byte[] key) {
        if (key == null || key.length != VaultEnvelope.KEY_LENGTH) {
            throw new IllegalArgumentException("Unlocked key must be 32 bytes");
        }
        this.key = key;
    }

    public synchronized byte[] copyKey() {
        if (key == null) {
            throw new IllegalStateException("Unlocked key is closed");
        }
        return key.clone();
    }

    public synchronized boolean isClosed() {
        return key == null;
    }

    @Override
    public synchronized void close() {
        if (key != null) {
            Arrays.fill(key, (byte) 0);
            key = null;
        }
    }
}
