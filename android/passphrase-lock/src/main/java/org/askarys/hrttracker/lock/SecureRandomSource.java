package org.askarys.hrttracker.lock;

import java.security.SecureRandom;

final class SecureRandomSource implements RandomSource {
    private final SecureRandom random = new SecureRandom();

    @Override
    public void nextBytes(byte[] target) {
        random.nextBytes(target);
    }
}
