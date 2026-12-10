package org.askarys.hrttracker.lock;

interface RandomSource {
    void nextBytes(byte[] target);
}
