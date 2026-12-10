package org.askarys.hrttracker.lock;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.util.Arrays;

import org.junit.Test;

public class VaultEnvelopeTest {
    private static final int ITERATIONS = 100_000;
    private static final char[] PASSPHRASE = "correct horse battery staple".toCharArray();
    private static final char[] DURESS = "this is not the passphrase".toCharArray();
    private final Kdf kdf = new TestKdf();

    @Test
    public void sealsAndOpensDatabaseKey() throws Exception {
        byte[] databaseKey = key(0x42);
        byte[] envelope = seal(PASSPHRASE, null, databaseKey);

        assertEquals(VaultEnvelope.ENVELOPE_LENGTH, envelope.length);
        assertArrayEquals(VaultEnvelope.MAGIC, Arrays.copyOf(envelope, 8));
        assertEquals(VaultEnvelope.VERSION, intAt(envelope, 8));
        assertEquals(VaultEnvelope.KDF_PBKDF2_SHA256, intAt(envelope, 12));
        assertEquals(ITERATIONS, intAt(envelope, 16));
        assertEquals(VaultEnvelope.SALT_LENGTH, intAt(envelope, 20));
        assertEquals(VaultEnvelope.NONCE_LENGTH, intAt(envelope, 56));
        assertEquals(VaultEnvelope.WRAPPED_LENGTH, intAt(envelope, 104));

        VaultEnvelope.OpenResult result = VaultEnvelope.open(PASSPHRASE, envelope, kdf);
        assertArrayEquals(databaseKey, result.key);
        assertFalse(result.duress);
        assertEquals(ITERATIONS, result.iterations);
    }

    @Test
    public void opensDuressWithoutReturningKey() throws Exception {
        byte[] envelope = seal(PASSPHRASE, DURESS, key(0x24));

        VaultEnvelope.OpenResult normal = VaultEnvelope.open(PASSPHRASE, envelope, kdf);
        assertArrayEquals(key(0x24), normal.key);
        assertFalse(normal.duress);

        VaultEnvelope.OpenResult duress = VaultEnvelope.open(DURESS, envelope, kdf);
        assertNull(duress.key);
        assertTrue(duress.duress);
        assertEquals(ITERATIONS, duress.iterations);
    }

    @Test
    public void wrongPassphraseIsRejected() throws Exception {
        byte[] envelope = seal(PASSPHRASE, DURESS, key(0x11));
        assertThrows(InvalidPassphraseException.class,
                () -> VaultEnvelope.open("wrong".toCharArray(), envelope, kdf));
    }

    @Test
    public void duressVerifierIsZeroWithoutDuress() throws Exception {
        byte[] envelope = seal(PASSPHRASE, null, key(0x11));
        for (int index = 88; index < 104; index++) {
            assertEquals(0, envelope[index]);
        }
    }

    @Test
    public void duressVerifierDiffersFromNormalVerifier() throws Exception {
        byte[] envelope = seal(PASSPHRASE, DURESS, key(0x11));
        assertFalse(Arrays.equals(Arrays.copyOfRange(envelope, 72, 88),
                Arrays.copyOfRange(envelope, 88, 104)));
    }

    @Test
    public void rejectsTamperedEnvelope() throws Exception {
        byte[] original = seal(PASSPHRASE, null, key(0x11));
        for (int offset : new int[]{0, 8, 12, 16, 48, 80, 155}) {
            byte[] tampered = original.clone();
            tampered[offset] ^= 0x01;
            assertThrows("offset " + offset, VaultException.class,
                    () -> VaultEnvelope.open(PASSPHRASE, tampered, kdf));
        }
    }

    @Test
    public void rejectsTruncatedAndExtendedEnvelopes() throws Exception {
        byte[] original = seal(PASSPHRASE, null, key(0x11));
        for (int length : new int[]{0, 7, 8, 20, 56, 72, 104, 155}) {
            byte[] truncated = Arrays.copyOf(original, length);
            assertThrows(VaultException.class,
                    () -> VaultEnvelope.open(PASSPHRASE, truncated, kdf));
        }
        byte[] extended = Arrays.copyOf(original, original.length + 1);
        assertThrows(VaultException.class,
                () -> VaultEnvelope.open(PASSPHRASE, extended, kdf));
    }

    @Test
    public void rejectsUnsupportedVersionAndKdf() throws Exception {
        byte[] original = seal(PASSPHRASE, null, key(0x11));
        byte[] version = original.clone();
        putInt(version, 8, 2);
        assertThrows(VaultException.class, () -> VaultEnvelope.open(PASSPHRASE, version, kdf));

        byte[] kdfId = original.clone();
        putInt(kdfId, 12, 2);
        assertThrows(VaultException.class, () -> VaultEnvelope.open(PASSPHRASE, kdfId, kdf));
    }

    @Test
    public void rejectsIterationsOutsideSupportedRange() throws Exception {
        byte[] tooLow = seal(PASSPHRASE, null, key(0x11));
        putInt(tooLow, 16, VaultEnvelope.MIN_ITERATIONS - 1);
        assertThrows(VaultException.class,
                () -> VaultEnvelope.open(PASSPHRASE, tooLow, kdf));

        byte[] tooHigh = seal(PASSPHRASE, null, key(0x11));
        putInt(tooHigh, 16, VaultEnvelope.MAX_ITERATIONS + 1);
        assertThrows(VaultException.class,
                () -> VaultEnvelope.open(PASSPHRASE, tooHigh, kdf));
    }

    @Test
    public void rejectsEqualNormalAndDuressPassphrases() {
        assertThrows(GeneralSecurityException.class,
                () -> seal(PASSPHRASE, PASSPHRASE.clone(), key(0x11)));
    }

    @Test
    public void rejectsInvalidDatabaseKeyLength() {
        assertThrows(GeneralSecurityException.class,
                () -> VaultEnvelope.seal(PASSPHRASE, null, new byte[31], kdf,
                        new FixedRandom(new byte[]{1, 2, 3}), ITERATIONS));
    }

    @Test
    public void rejectsEmptyPassphrase() {
        assertThrows(GeneralSecurityException.class,
                () -> VaultEnvelope.seal(new char[0], null, key(0x11), kdf,
                        new FixedRandom(new byte[]{1, 2, 3}), ITERATIONS));
        assertThrows(InvalidPassphraseException.class,
                () -> VaultEnvelope.open(new char[0], seal(PASSPHRASE, null, key(0x11)), kdf));
    }

    private byte[] seal(char[] passphrase, char[] duress, byte[] databaseKey) throws Exception {
        return VaultEnvelope.seal(passphrase, duress, databaseKey, kdf,
                new FixedRandom(new byte[]{1, 2, 3, 4, 5}), ITERATIONS);
    }

    private static byte[] key(int value) {
        byte[] key = new byte[32];
        Arrays.fill(key, (byte) value);
        return key;
    }

    private static int intAt(byte[] bytes, int offset) {
        return ((bytes[offset] & 0xff) << 24)
                | ((bytes[offset + 1] & 0xff) << 16)
                | ((bytes[offset + 2] & 0xff) << 8)
                | (bytes[offset + 3] & 0xff);
    }

    private static void putInt(byte[] bytes, int offset, int value) {
        bytes[offset] = (byte) (value >>> 24);
        bytes[offset + 1] = (byte) (value >>> 16);
        bytes[offset + 2] = (byte) (value >>> 8);
        bytes[offset + 3] = (byte) value;
    }

    private static final class TestKdf implements Kdf {
        @Override
        public byte[] derive(char[] passphrase, byte[] salt, int iterations, int length)
                throws GeneralSecurityException {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            digest.update(salt);
            digest.update(Integer.toString(iterations).getBytes(StandardCharsets.US_ASCII));
            digest.update(new String(passphrase).getBytes(StandardCharsets.UTF_8));
            return Arrays.copyOf(digest.digest(), length);
        }
    }
}
