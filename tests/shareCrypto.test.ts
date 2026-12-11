import { gunzipSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import { Ester, Route } from '../src/domain/types';
import { buildSharedDosageSnapshot } from '../src/services/shareSnapshot';
import { sealSnapshotForLink } from '../src/services/sharing';
import {
    decryptShareSnapshot,
    encryptShareSnapshot,
    generateShareKey,
    MAX_DECOMPRESSED_SHARE_BYTES,
    parseShareFragment,
    shareUrlWithKey,
    unwrapShareKey,
    wrapShareKey,
} from '../src/services/shareCrypto';
import { MAX_SHARE_EVENTS, sanitizeEncryptedShareSnapshot, sanitizeShareSnapshot } from '../shareSnapshotSchema';
import { aesGcmDecrypt, aesGcmEncrypt } from '../src/utils/cryptoCompat';

const snapshot = {
    version: 1,
    mode: 'transfem',
    timezone: 'Europe/Berlin',
    createdAt: 1_760_000_000_000,
    events: [
        { id: 'a', route: 'injection', timeH: 489_000, doseMG: 5, ester: 'EV', extras: {} },
        { id: 'b', route: 'sublingual', timeH: 489_024, doseMG: 2, ester: 'E2', extras: { sublingualTheta: 0.11 } },
    ],
    simulation: null,
};

const cloudKey = btoa(String.fromCharCode(...new Uint8Array(32).fill(7)));
const otherCloudKey = btoa(String.fromCharCode(...new Uint8Array(32).fill(9)));

describe('v1 share route compatibility', () => {
    const oral = { id: 'local-oral', route: Route.oral, timeH: 489_000, doseMG: 2, ester: Ester.E2, extras: {} };
    const nasal = { ...oral, id: 'local-nasal', route: Route.nasal, doseMG: 0.0125 };
    const sc = { ...oral, id: 'local-sc', route: Route.sc, doseMG: 1.2 };
    const pellet = { ...oral, id: 'local-pellet', route: Route.pellet, doseMG: 10 };

    it('replaces local batch IDs with a boolean through snapshot building and encrypted sharing', async () => {
        const shared = buildSharedDosageSnapshot({
            mode: 'transfem',
            events: [
                { ...oral, reconstructedBatchId: 'private-batch' },
                { ...nasal, reconstructedBatchId: 'private-batch' },
                sc,
            ],
            simulation: null,
            calibrationFn: () => 1,
        });
        expect(JSON.stringify(shared)).not.toMatch(/reconstructedBatchId|private-batch/);
        const key = generateShareKey();
        const opened = await decryptShareSnapshot(await sealSnapshotForLink(shared, key), key);
        expect(opened?.events.map(event => [event.route, event.reconstructed])).toEqual([
            [Route.oral, true],
            [Route.nasal, true],
            [Route.sc, undefined],
        ]);
        expect(JSON.stringify(opened)).not.toMatch(/reconstructedBatchId|private-batch/);
    });

    it('only accepts boolean reconstruction markers and omits false markers', () => {
        const withMarker = (reconstructed: unknown) =>
            sanitizeShareSnapshot({ ...snapshot, events: [{ ...oral, reconstructed }] });
        expect(withMarker('true').error).toContain('.reconstructed');
        expect(withMarker(false).snapshot?.events).toEqual([oral]);
    });

    it('keeps new routes out of the v1 events an older live viewer validates', async () => {
        const key = generateShareKey();
        const local = {
            ...snapshot,
            version: 1 as const,
            mode: 'transfem' as const,
            username: 'private',
            extendedRouteEvents: [{ ...nasal, id: 'private-local-id' }],
            events: [{ ...nasal, note: 'private' }, oral, sc, pellet],
        };
        const sealed = await sealSnapshotForLink(local, key);
        const plain = await aesGcmDecrypt(
            Buffer.from(key, 'base64url'),
            Buffer.from(sealed.iv, 'base64'),
            Buffer.from(sealed.data, 'base64'),
            new TextEncoder().encode('hrt-share-snapshot-v1'),
        );
        const json = new TextDecoder().decode(sealed.z === 1 ? gunzipSync(plain) : plain);
        const wire = JSON.parse(json);

        // 769deea1 checks the routes in root events and discards unknown root fields.
        expect(wire).toEqual({
            ...snapshot,
            events: [{ ...oral, id: expect.any(String) }],
            extendedRouteEvents: [nasal, sc, pellet].map(event => ({ ...event, id: expect.any(String) })),
        });
        expect(json).not.toContain('local-');
        expect(await decryptShareSnapshot(sealed, key)).toEqual({
            ...snapshot,
            events: [...wire.events, ...wire.extendedRouteEvents],
        });
    });

    it('opens the v1 layout written by 155bc374 with new routes in root events', async () => {
        const key = generateShareKey();
        const previousSnapshot = { ...snapshot, events: [nasal, oral, sc, pellet] };
        const sealed = await encryptShareSnapshot(previousSnapshot, key);
        expect(await decryptShareSnapshot(sealed, key)).toEqual(previousSnapshot);
    });

    it.each([
        ['a non-array extension', null],
        ['a legacy route tucked into the extension', [oral]],
        ['an unrecognized route', [{ ...nasal, route: 'unknown' }]],
        ['a repeated ID across the two arrays', [{ ...nasal, id: snapshot.events[0].id }]],
        ['an unsupported extra field', [{ ...nasal, extras: { privateValue: 1 } }]],
    ])('rejects %s after decrypting', async (_label, extendedRouteEvents) => {
        const key = generateShareKey();
        const sealed = await encryptShareSnapshot({ ...snapshot, extendedRouteEvents }, key);
        expect(await decryptShareSnapshot(sealed, key)).toBeNull();
    });

    it('applies the event limit to both arrays together', () => {
        const events = Array.from({ length: MAX_SHARE_EVENTS }, (_, i) => ({ ...oral, id: `oral-${i}` }));
        const wire = { ...snapshot, events, extendedRouteEvents: [nasal] };
        expect(sanitizeShareSnapshot({ ...wire, events: events.slice(1) }).snapshot?.events).toHaveLength(
            MAX_SHARE_EVENTS,
        );
        expect(sanitizeShareSnapshot(wire).snapshot).toBeUndefined();
    });
});

describe('share link encryption', () => {
    it('opens with the key it was sealed with', async () => {
        const key = generateShareKey();
        const sealed = await encryptShareSnapshot(snapshot, key);
        expect(await decryptShareSnapshot(sealed, key)).toEqual(snapshot);
    });

    it('keeps the plaintext out of what the server stores', async () => {
        const sealed = await encryptShareSnapshot(snapshot, generateShareKey());
        const stored = JSON.stringify(sealed);
        expect(stored).not.toContain('Europe/Berlin');
        expect(stored).not.toContain('injection');
        expect(sanitizeEncryptedShareSnapshot(sealed).envelope).toEqual(sealed);
    });

    it('refuses a wrong, missing or truncated key', async () => {
        const key = generateShareKey();
        const sealed = await encryptShareSnapshot(snapshot, key);
        expect(await decryptShareSnapshot(sealed, generateShareKey())).toBeNull();
        expect(await decryptShareSnapshot(sealed, key.slice(0, 40))).toBeNull();
        expect(await decryptShareSnapshot(sealed, '')).toBeNull();
    });

    it('refuses ciphertext that was changed', async () => {
        const key = generateShareKey();
        const sealed = await encryptShareSnapshot(snapshot, key);
        const bytes = Uint8Array.from(atob(sealed.data), c => c.charCodeAt(0));
        bytes[0] ^= 1;
        const tampered = { ...sealed, data: btoa(String.fromCharCode(...bytes)) };
        expect(await decryptShareSnapshot(tampered, key)).toBeNull();
    });

    it('drops fields a snapshot should never carry', async () => {
        const key = generateShareKey();
        const sealed = await encryptShareSnapshot(
            { ...snapshot, username: 'someone', events: [{ ...snapshot.events[0], note: 'private' }] },
            key,
        );
        const opened = await decryptShareSnapshot(sealed, key);
        expect(opened).not.toHaveProperty('username');
        expect(opened?.events[0]).not.toHaveProperty('note');
    });

    it('rejects a payload of the wrong shape after decrypting', async () => {
        const key = generateShareKey();
        const sealed = await encryptShareSnapshot({ ...snapshot, mode: 'other' }, key);
        expect(await decryptShareSnapshot(sealed, key)).toBeNull();
    });

    it('refuses a compressed snapshot that expands past the decompression limit', async () => {
        const key = generateShareKey();
        // Zeroes compress to a tiny envelope but expand well past the maximum
        // snapshot size. The viewer must stop before buffering it all.
        const bomb = new Uint8Array(MAX_DECOMPRESSED_SHARE_BYTES + 1024);
        const compressed = new Uint8Array(
            await new Response(new Blob([bomb]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer(),
        );
        const keyBytes = Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/') + '='), c => c.charCodeAt(0));
        const iv = new Uint8Array(12);
        const sealed = {
            e2ee: 1 as const,
            z: 1 as const,
            iv: btoa(String.fromCharCode(...iv)),
            data: btoa(
                String.fromCharCode(
                    ...(await aesGcmEncrypt(
                        keyBytes,
                        iv,
                        compressed,
                        new TextEncoder().encode('hrt-share-snapshot-v1'),
                    )),
                ),
            ),
        };
        expect(sanitizeEncryptedShareSnapshot(sealed).envelope).toEqual(sealed);

        let decompressedBytes = 0;
        const original = Response.prototype.arrayBuffer;
        (Response.prototype as any).arrayBuffer = async function (this: Response) {
            const buffer = await original.call(this);
            decompressedBytes = buffer.byteLength;
            return buffer;
        };
        try {
            expect(await decryptShareSnapshot(sealed, key)).toBeNull();
        } finally {
            (Response.prototype as any).arrayBuffer = original;
        }
        // Before the fix this was the full expansion.
        expect(decompressedBytes).toBe(0);
    });

    it('accepts output exactly at the limit and rejects one byte over', async () => {
        const key = generateShareKey();
        const sealed = await encryptShareSnapshot(snapshot, key);
        const exact = new TextEncoder().encode(JSON.stringify(snapshot)).byteLength;
        expect(await decryptShareSnapshot(sealed, key, exact)).toEqual(snapshot);
        expect(await decryptShareSnapshot(sealed, key, exact - 1)).toBeNull();
    });

    it('rejects deeply nested JSON before parsing it', async () => {
        const key = generateShareKey();
        let deep: unknown = 1;
        for (let i = 0; i < 100; i++) deep = [deep];
        const sealed = await encryptShareSnapshot(deep, key);
        const parse = vi.spyOn(JSON, 'parse');
        try {
            expect(await decryptShareSnapshot(sealed, key)).toBeNull();
            expect(parse).not.toHaveBeenCalled();
        } finally {
            parse.mockRestore();
        }
    });
});

describe('live link keys', () => {
    it('unwrap with the cloud key that wrapped them, and nothing else', async () => {
        const key = generateShareKey();
        const wrapped = await wrapShareKey(key, 'transmasc', cloudKey);
        expect(await unwrapShareKey(wrapped, cloudKey)).toEqual({ key, mode: 'transmasc' });
        expect(await unwrapShareKey(wrapped, otherCloudKey)).toBeNull();
    });

    it('cannot be swapped for a share snapshot or the other way round', async () => {
        const key = generateShareKey();
        const wrapped = await wrapShareKey(key, 'transfem', cloudKey);
        // Same AES key bytes, different purpose: the associated data keeps them apart.
        const sameBytes = cloudKey.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
        expect(await decryptShareSnapshot({ e2ee: 1, z: 0, iv: wrapped.iv, data: wrapped.data }, sameBytes)).toBeNull();
    });
});

describe('share link fragments', () => {
    it('round-trip the token and key', () => {
        const token = 'A'.repeat(43);
        const key = generateShareKey();
        const url = shareUrlWithKey(`https://example.org/share/#${token}`, key);
        expect(parseShareFragment(new URL(url).hash.slice(1))).toEqual({ token, key });
    });

    it('read a link from before encryption as token only', () => {
        expect(parseShareFragment('B'.repeat(43))).toEqual({ token: 'B'.repeat(43), key: null });
    });
});

it('gives linked patch removals fresh references for each share while preserving the pairing', async () => {
    const application = {
        id: 'local-apply',
        route: Route.patchApply,
        timeH: 489000,
        doseMG: 0,
        ester: Ester.E2,
        extras: {},
    };
    const removal = {
        ...application,
        id: 'local-remove',
        route: Route.patchRemove,
        timeH: 489001,
        patchApplicationId: application.id,
    };
    const orphan = { ...removal, id: 'local-orphan', patchApplicationId: 'local-deleted-patch' };
    const local = buildSharedDosageSnapshot({
        mode: 'transfem',
        events: [removal, application, orphan],
        simulation: null,
        calibrationFn: () => 1,
    });
    expect(JSON.stringify(local.events)).not.toContain('local-');
    expect(local.events[0].patchApplicationId).toBe(local.events[1].id);
    const key = generateShareKey();
    const openLink = async () => (await decryptShareSnapshot(await sealSnapshotForLink(local, key), key))!.events;
    const first = await openLink();
    const second = await openLink();
    for (const events of [first, second]) {
        expect(events[0].patchApplicationId).toBe(events[1].id);
        expect(events[1].id).not.toBe(local.events[1].id);
        expect(events[2].patchApplicationId).toBeTruthy();
        expect(events.map(event => event.id)).not.toContain(events[2].patchApplicationId);
    }
    expect(first[0].patchApplicationId).not.toBe(second[0].patchApplicationId);
});
