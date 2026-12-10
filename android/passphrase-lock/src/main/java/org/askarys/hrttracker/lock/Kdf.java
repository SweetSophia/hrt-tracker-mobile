package org.askarys.hrttracker.lock;

import java.security.GeneralSecurityException;

interface Kdf {
    byte[] derive(char[] passphrase, byte[] salt, int iterations, int length) throws GeneralSecurityException;
}
