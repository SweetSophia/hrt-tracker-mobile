package org.askarys.hrttracker.lock;

import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.util.Arrays;

import javax.crypto.AEADBadTagException;
import javax.crypto.Cipher;
import javax.crypto.Mac;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

final class VaultEnvelope {
    static final byte[] MAGIC = {'H', 'R', 'T', 'V', 'L', 'T', '1', '\n'};
    static final int VERSION = 1;
    static final int KDF_PBKDF2_SHA256 = 1;
    static final int DEFAULT_ITERATIONS = 600_000;
    static final int MIN_ITERATIONS = 100_000;
    static final int MAX_ITERATIONS = 1_000_000;
    static final int SALT_LENGTH = 32;
    static final int NONCE_LENGTH = 12;
    static final int KEY_LENGTH = 32;
    static final int TAG_LENGTH = 16;
    static final int VERIFIER_LENGTH = 16;
    static final int WRAPPED_LENGTH = KEY_LENGTH + TAG_LENGTH;
    static final int HEADER_BASE_LENGTH = 72;
    static final int AAD_LENGTH = 104;
    static final int ENVELOPE_LENGTH = 156;

    private static final String ENC_LABEL = "hrt-vault-enc-v1";
    private static final String AUTH_KEY_LABEL = "hrt-vault-auth-key-v1";
    private static final String NORMAL_LABEL = "hrt-vault-auth-v1";
    private static final String DURESS_LABEL = "hrt-vault-duress-v1";

    private VaultEnvelope() {}

    static byte[] seal(
            char[] passphrase,
            char[] duress,
            byte[] databaseKey,
            Kdf kdf,
            RandomSource random,
            int iterations)
            throws GeneralSecurityException {
        if (passphrase == null || passphrase.length == 0) {
            throw new GeneralSecurityException("Passphrase is required");
        }
        if (databaseKey == null || databaseKey.length != KEY_LENGTH) {
            throw new GeneralSecurityException("Database key must be 32 bytes");
        }
        if (kdf == null || random == null) {
            throw new GeneralSecurityException("KDF and random source are required");
        }
        validateIterations(iterations);

        byte[] salt = new byte[SALT_LENGTH];
        byte[] nonce = new byte[NONCE_LENGTH];
        byte[] kek = null;
        byte[] encKey = null;
        byte[] authKey = null;
        byte[] duressKek = null;
        byte[] duressAuthKey = null;
        byte[] headerBase = null;
        byte[] normalVerifier = null;
        byte[] duressVerifier = new byte[VERIFIER_LENGTH];
        byte[] aad = null;
        byte[] wrapped = null;
        try {
            random.nextBytes(salt);
            random.nextBytes(nonce);
            kek = kdf.derive(passphrase, salt, iterations, KEY_LENGTH);
            encKey = subkey(kek, ENC_LABEL);
            authKey = subkey(kek, AUTH_KEY_LABEL);
            headerBase = headerBase(salt, nonce, iterations);
            normalVerifier = verifier(authKey, NORMAL_LABEL, headerBase);

            if (duress != null && duress.length > 0) {
                if (equal(passphrase, duress)) {
                    throw new GeneralSecurityException("Normal and duress passphrases must differ");
                }
                duressKek = kdf.derive(duress, salt, iterations, KEY_LENGTH);
                duressAuthKey = subkey(duressKek, AUTH_KEY_LABEL);
                duressVerifier = verifier(duressAuthKey, DURESS_LABEL, headerBase);
            }

            aad = new byte[AAD_LENGTH];
            System.arraycopy(headerBase, 0, aad, 0, HEADER_BASE_LENGTH);
            System.arraycopy(normalVerifier, 0, aad, HEADER_BASE_LENGTH, VERIFIER_LENGTH);
            System.arraycopy(duressVerifier, 0, aad, HEADER_BASE_LENGTH + VERIFIER_LENGTH,
                    VERIFIER_LENGTH);

            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(encKey, "AES"),
                    new GCMParameterSpec(TAG_LENGTH * 8, nonce));
            cipher.updateAAD(aad);
            wrapped = cipher.doFinal(databaseKey);
            if (wrapped.length != WRAPPED_LENGTH) {
                throw new GeneralSecurityException("Unexpected wrapped key length");
            }

            ByteBuffer output = ByteBuffer.allocate(ENVELOPE_LENGTH);
            output.put(MAGIC);
            output.putInt(VERSION);
            output.putInt(KDF_PBKDF2_SHA256);
            output.putInt(iterations);
            output.putInt(SALT_LENGTH);
            output.put(salt);
            output.putInt(NONCE_LENGTH);
            output.put(nonce);
            output.put(normalVerifier);
            output.put(duressVerifier);
            output.putInt(WRAPPED_LENGTH);
            output.put(wrapped);
            return output.array();
        } finally {
            zero(kek);
            zero(encKey);
            zero(authKey);
            zero(duressKek);
            zero(duressAuthKey);
            zero(salt);
            zero(nonce);
            zero(headerBase);
            zero(normalVerifier);
            zero(duressVerifier);
            zero(aad);
            zero(wrapped);
        }
    }

    static OpenResult open(char[] passphrase, byte[] envelope, Kdf kdf)
            throws VaultException, GeneralSecurityException {
        if (passphrase == null || passphrase.length == 0) {
            throw new InvalidPassphraseException();
        }
        if (envelope == null || envelope.length != ENVELOPE_LENGTH) {
            throw new VaultException("Vault envelope has an invalid length");
        }
        if (kdf == null) {
            throw new GeneralSecurityException("KDF is required");
        }

        byte[] salt;
        byte[] nonce;
        byte[] normalVerifier;
        byte[] duressVerifier;
        byte[] wrapped;
        int iterations;
        try {
            ByteBuffer input = ByteBuffer.wrap(envelope);
            byte[] magic = new byte[MAGIC.length];
            input.get(magic);
            if (!Arrays.equals(MAGIC, magic)) {
                throw new VaultException("Vault envelope magic is invalid");
            }
            int version = input.getInt();
            if (version != VERSION) {
                throw new VaultException("Vault envelope version is unsupported");
            }
            int kdfId = input.getInt();
            if (kdfId != KDF_PBKDF2_SHA256) {
                throw new VaultException("Vault envelope KDF is unsupported");
            }
            iterations = input.getInt();
            try {
                validateIterations(iterations);
            } catch (GeneralSecurityException error) {
                throw new VaultException("Vault envelope iteration count is invalid", error);
            }
            int saltLength = input.getInt();
            if (saltLength != SALT_LENGTH) {
                throw new VaultException("Vault envelope salt length is invalid");
            }
            salt = new byte[SALT_LENGTH];
            input.get(salt);
            int nonceLength = input.getInt();
            if (nonceLength != NONCE_LENGTH) {
                throw new VaultException("Vault envelope nonce length is invalid");
            }
            nonce = new byte[NONCE_LENGTH];
            input.get(nonce);
            normalVerifier = new byte[VERIFIER_LENGTH];
            input.get(normalVerifier);
            duressVerifier = new byte[VERIFIER_LENGTH];
            input.get(duressVerifier);
            int wrappedLength = input.getInt();
            if (wrappedLength != WRAPPED_LENGTH || input.remaining() != WRAPPED_LENGTH) {
                throw new VaultException("Vault envelope wrapped key length is invalid");
            }
            wrapped = new byte[WRAPPED_LENGTH];
            input.get(wrapped);
            if (input.hasRemaining()) {
                throw new VaultException("Vault envelope has trailing data");
            }
        } catch (VaultException error) {
            throw error;
        } catch (RuntimeException error) {
            throw new VaultException("Vault envelope is malformed", error);
        }

        byte[] headerBase = null;
        byte[] aad = null;
        byte[] kek = null;
        byte[] encKey = null;
        byte[] authKey = null;
        byte[] calculated = null;
        byte[] duressCalculated = null;
        try {
            headerBase = headerBase(salt, nonce, iterations);
            aad = new byte[AAD_LENGTH];
            System.arraycopy(headerBase, 0, aad, 0, HEADER_BASE_LENGTH);
            System.arraycopy(normalVerifier, 0, aad, HEADER_BASE_LENGTH, VERIFIER_LENGTH);
            System.arraycopy(duressVerifier, 0, aad, HEADER_BASE_LENGTH + VERIFIER_LENGTH,
                    VERIFIER_LENGTH);

            kek = kdf.derive(passphrase, salt, iterations, KEY_LENGTH);
            encKey = subkey(kek, ENC_LABEL);
            authKey = subkey(kek, AUTH_KEY_LABEL);
            calculated = verifier(authKey, NORMAL_LABEL, headerBase);
            if (MessageDigest.isEqual(normalVerifier, calculated)) {
                byte[] key;
                try {
                    Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
                    cipher.init(Cipher.DECRYPT_MODE, new SecretKeySpec(encKey, "AES"),
                            new GCMParameterSpec(TAG_LENGTH * 8, nonce));
                    cipher.updateAAD(aad);
                    key = cipher.doFinal(wrapped);
                } catch (AEADBadTagException error) {
                    throw new VaultException("Vault envelope is corrupted", error);
                }
                if (key.length != KEY_LENGTH) {
                    zero(key);
                    throw new VaultException("Wrapped key has an invalid length");
                }
                return new OpenResult(key, false, iterations);
            }

            boolean hasDuress = false;
            for (byte value : duressVerifier) {
                if (value != 0) {
                    hasDuress = true;
                    break;
                }
            }
            if (hasDuress) {
                duressCalculated = verifier(authKey, DURESS_LABEL, headerBase);
                if (MessageDigest.isEqual(duressVerifier, duressCalculated)) {
                    return new OpenResult(null, true, iterations);
                }
            }
            throw new InvalidPassphraseException();
        } finally {
            zero(salt);
            zero(nonce);
            zero(normalVerifier);
            zero(duressVerifier);
            zero(wrapped);
            zero(headerBase);
            zero(aad);
            zero(kek);
            zero(encKey);
            zero(authKey);
            zero(calculated);
            zero(duressCalculated);
        }
    }

    static boolean hasDuress(byte[] envelope) throws VaultException {
        if (envelope == null || envelope.length != ENVELOPE_LENGTH) {
            throw new VaultException("Vault envelope has an invalid length");
        }
        for (int index = HEADER_BASE_LENGTH + VERIFIER_LENGTH;
                index < HEADER_BASE_LENGTH + (VERIFIER_LENGTH * 2);
                index++) {
            if (envelope[index] != 0) {
                return true;
            }
        }
        return false;
    }

    private static boolean equal(char[] left, char[] right) {
        int difference = left.length ^ right.length;
        int length = Math.min(left.length, right.length);
        for (int index = 0; index < length; index++) {
            difference |= left[index] ^ right[index];
        }
        return difference == 0;
    }

    private static byte[] headerBase(byte[] salt, byte[] nonce, int iterations) {
        ByteBuffer output = ByteBuffer.allocate(HEADER_BASE_LENGTH);
        output.put(MAGIC);
        output.putInt(VERSION);
        output.putInt(KDF_PBKDF2_SHA256);
        output.putInt(iterations);
        output.putInt(SALT_LENGTH);
        output.put(salt);
        output.putInt(NONCE_LENGTH);
        output.put(nonce);
        return output.array();
    }

    private static byte[] subkey(byte[] kek, String label) throws GeneralSecurityException {
        Mac mac = Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec(kek, "HmacSHA256"));
        mac.update(label.getBytes(StandardCharsets.US_ASCII));
        return mac.doFinal();
    }

    private static byte[] verifier(byte[] key, String label, byte[] headerBase)
            throws GeneralSecurityException {
        Mac mac = Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec(key, "HmacSHA256"));
        mac.update(label.getBytes(StandardCharsets.US_ASCII));
        mac.update(headerBase);
        byte[] full = mac.doFinal();
        byte[] result = Arrays.copyOf(full, VERIFIER_LENGTH);
        zero(full);
        return result;
    }

    private static void validateIterations(int iterations) throws GeneralSecurityException {
        if (iterations < MIN_ITERATIONS || iterations > MAX_ITERATIONS) {
            throw new GeneralSecurityException("Iteration count is outside the supported range");
        }
    }

    private static void zero(byte[] value) {
        if (value != null) {
            Arrays.fill(value, (byte) 0);
        }
    }

    static final class OpenResult {
        final byte[] key;
        final boolean duress;
        final int iterations;

        OpenResult(byte[] key, boolean duress, int iterations) {
            this.key = key;
            this.duress = duress;
            this.iterations = iterations;
        }
    }
}
