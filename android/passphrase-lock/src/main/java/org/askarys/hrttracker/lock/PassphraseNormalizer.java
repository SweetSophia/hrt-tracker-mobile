package org.askarys.hrttracker.lock;

import java.security.GeneralSecurityException;

/** Normalizes a passphrase before it is used for key derivation. */
interface PassphraseNormalizer {
    char[] normalize(char[] passphrase) throws GeneralSecurityException;
}
