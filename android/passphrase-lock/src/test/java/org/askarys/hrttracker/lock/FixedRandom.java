package org.askarys.hrttracker.lock;

final class FixedRandom implements RandomSource {
    private final byte[] bytes;
    private int offset;

    FixedRandom(byte[] bytes) {
        this.bytes = bytes.clone();
    }

    @Override
    public void nextBytes(byte[] target) {
        for (int index = 0; index < target.length; index++) {
            target[index] = bytes[offset++ % bytes.length];
        }
    }
}
