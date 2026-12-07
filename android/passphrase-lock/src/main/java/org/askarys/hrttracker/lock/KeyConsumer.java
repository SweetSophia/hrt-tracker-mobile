package org.askarys.hrttracker.lock;

public interface KeyConsumer {
    void accept(byte[] key) throws Exception;
}
