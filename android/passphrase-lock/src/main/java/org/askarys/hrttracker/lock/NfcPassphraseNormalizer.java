package org.askarys.hrttracker.lock;

import android.icu.text.Normalizer2;

import java.security.GeneralSecurityException;
import java.util.Arrays;

/** Normalizes passphrases to Unicode NFC using Android's ICU implementation. */
final class NfcPassphraseNormalizer implements PassphraseNormalizer {
    private static final Normalizer2 NFC = Normalizer2.getNFCInstance();

    @Override
    public char[] normalize(char[] passphrase) throws GeneralSecurityException {
        if (passphrase == null) {
            return null;
        }
        CharArrayAppendable output = new CharArrayAppendable(passphrase.length + 8);
        try {
            NFC.normalize(new CharArraySequence(passphrase), output);
            return output.toCharArray();
        } catch (RuntimeException error) {
            throw new GeneralSecurityException("Unable to normalize passphrase", error);
        } finally {
            output.clear();
        }
    }

    private static final class CharArraySequence implements CharSequence {
        private final char[] chars;
        private final int start;
        private final int end;

        CharArraySequence(char[] chars) {
            this(chars, 0, chars.length);
        }

        private CharArraySequence(char[] chars, int start, int end) {
            this.chars = chars;
            this.start = start;
            this.end = end;
        }

        @Override
        public int length() {
            return end - start;
        }

        @Override
        public char charAt(int index) {
            if (index < 0 || index >= length()) {
                throw new IndexOutOfBoundsException();
            }
            return chars[start + index];
        }

        @Override
        public CharSequence subSequence(int start, int end) {
            if (start < 0 || end < start || end > length()) {
                throw new IndexOutOfBoundsException();
            }
            return new CharArraySequence(chars, this.start + start, this.start + end);
        }

        @Override
        public String toString() {
            // Do not materialize passphrase material as a String.
            return "CharArraySequence";
        }
    }

    private static final class CharArrayAppendable implements Appendable {
        private char[] buffer;
        private int length;

        CharArrayAppendable(int capacity) {
            buffer = new char[Math.max(16, capacity)];
        }

        @Override
        public Appendable append(char value) {
            ensureCapacity(1);
            buffer[length++] = value;
            return this;
        }

        @Override
        public Appendable append(CharSequence value) {
            if (value == null) {
                return append("null");
            }
            return append(value, 0, value.length());
        }

        @Override
        public Appendable append(CharSequence value, int start, int end) {
            if (value == null) {
                return append("null", start, end);
            }
            if (start < 0 || end < start || end > value.length()) {
                throw new IndexOutOfBoundsException();
            }
            ensureCapacity(end - start);
            for (int index = start; index < end; index++) {
                buffer[length++] = value.charAt(index);
            }
            return this;
        }

        char[] toCharArray() {
            return Arrays.copyOf(buffer, length);
        }

        void clear() {
            Arrays.fill(buffer, '\0');
            length = 0;
        }

        private void ensureCapacity(int additional) {
            if (length + additional <= buffer.length) {
                return;
            }
            int capacity = Math.max(buffer.length * 2, length + additional);
            char[] replacement = new char[capacity];
            System.arraycopy(buffer, 0, replacement, 0, length);
            Arrays.fill(buffer, '\0');
            buffer = replacement;
        }
    }
}
