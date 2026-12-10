package org.askarys.hrttracker.lock;

import java.security.GeneralSecurityException;
import java.text.Normalizer;

final class JavaNfcNormalizer implements PassphraseNormalizer {
    @Override
    public char[] normalize(char[] passphrase) throws GeneralSecurityException {
        if (passphrase == null) {
            return null;
        }
        try {
            return Normalizer.normalize(new String(passphrase), Normalizer.Form.NFC).toCharArray();
        } catch (RuntimeException error) {
            throw new GeneralSecurityException("Unable to normalize passphrase", error);
        }
    }
}
