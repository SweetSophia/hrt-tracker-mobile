package org.askarys.hrttracker.lock;

public class DuressException extends VaultException {
    public DuressException() {
        super("Duress passphrase accepted; the local vault wipe was attempted");
    }
}
