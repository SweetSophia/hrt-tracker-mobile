package org.askarys.hrttracker.lock;

public class InvalidPassphraseException extends VaultException {
    public InvalidPassphraseException() {
        super("Passphrase is incorrect");
    }
}
