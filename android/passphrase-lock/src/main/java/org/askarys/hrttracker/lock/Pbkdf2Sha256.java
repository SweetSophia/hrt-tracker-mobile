package org.askarys.hrttracker.lock;

import java.nio.ByteBuffer;
import java.nio.CharBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.CharsetEncoder;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.util.Arrays;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

final class Pbkdf2Sha256 implements Kdf {
    private static final int BLOCK_LENGTH = 32;

    @Override
    public byte[] derive(char[] passphrase, byte[] salt, int iterations, int length)
            throws GeneralSecurityException {
        if (passphrase == null || passphrase.length == 0) {
            throw new GeneralSecurityException("Passphrase is required");
        }
        if (salt == null || salt.length == 0) {
            throw new GeneralSecurityException("Salt is required");
        }
        if (iterations < 1) {
            throw new GeneralSecurityException("Iteration count must be positive");
        }
        if (length < 1) {
            throw new GeneralSecurityException("Derived key length must be positive");
        }

        byte[] password = encode(passphrase);
        byte[] output = new byte[length];
        byte[] u = null;
        byte[] accumulator = null;
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(password, "HmacSHA256"));
            int blocks = (length + BLOCK_LENGTH - 1) / BLOCK_LENGTH;
            for (int block = 1; block <= blocks; block++) {
                byte[] blockIndex = {
                    (byte) (block >>> 24),
                    (byte) (block >>> 16),
                    (byte) (block >>> 8),
                    (byte) block
                };
                mac.update(salt);
                mac.update(blockIndex);
                u = mac.doFinal();
                accumulator = u.clone();
                for (int round = 1; round < iterations; round++) {
                    byte[] next = mac.doFinal(u);
                    Arrays.fill(u, (byte) 0);
                    u = next;
                    for (int index = 0; index < BLOCK_LENGTH; index++) {
                        accumulator[index] ^= u[index];
                    }
                }
                int offset = (block - 1) * BLOCK_LENGTH;
                int count = Math.min(BLOCK_LENGTH, length - offset);
                System.arraycopy(accumulator, 0, output, offset, count);
                Arrays.fill(u, (byte) 0);
                Arrays.fill(accumulator, (byte) 0);
            }
            return output;
        } finally {
            Arrays.fill(password, (byte) 0);
            if (u != null) {
                Arrays.fill(u, (byte) 0);
            }
            if (accumulator != null) {
                Arrays.fill(accumulator, (byte) 0);
            }
        }
    }

    private static byte[] encode(char[] passphrase) throws GeneralSecurityException {
        CharsetEncoder encoder = StandardCharsets.UTF_8.newEncoder()
                .onMalformedInput(CodingErrorAction.REPORT)
                .onUnmappableCharacter(CodingErrorAction.REPORT);
        ByteBuffer encoded = null;
        try {
            encoded = encoder.encode(CharBuffer.wrap(passphrase));
            byte[] bytes = new byte[encoded.remaining()];
            encoded.get(bytes);
            return bytes;
        } catch (CharacterCodingException error) {
            throw new GeneralSecurityException("Passphrase is not valid Unicode", error);
        } finally {
            if (encoded != null && encoded.hasArray()) {
                Arrays.fill(encoded.array(), (byte) 0);
            }
        }
    }
}
