import type { DoseWidgetAction } from './contracts/doseWidgets';

export class DoseWidgetScopeError extends Error {
    constructor() {
        super('Dose widget scope changed');
        this.name = 'DoseWidgetScopeError';
    }
}

/** Publish in UI order, including language or clock changes that leave the record revision unchanged. */
export function createDoseWidgetPublisher<T>(publish: (snapshot: T, scope: string) => Promise<void>) {
    let queue = Promise.resolve();
    let lastScope: string | undefined;
    let lastSnapshot: string | undefined;
    return {
        submit(snapshot: T, scope: string): Promise<void> {
            const signature = JSON.stringify(snapshot);
            const next = queue.then(async () => {
                if (scope === lastScope && signature === lastSnapshot) return;
                await publish(snapshot, scope);
                lastScope = scope;
                lastSnapshot = signature;
            });
            queue = next.catch(() => undefined);
            return next;
        },
    };
}

/** The session can retry this token's original finish without repeating its handler. */
export class DoseWidgetAcknowledgementError extends Error {
    constructor(
        readonly token: string,
        readonly retry: () => Promise<void>,
        cause: unknown,
    ) {
        super('Widget action acknowledgement failed', { cause });
        this.name = 'DoseWidgetAcknowledgementError';
    }
}

const unacknowledged = new WeakMap<object, () => Promise<void>>();

export function createDoseWidgetDrain(
    takeAction: () => Promise<{ action: DoseWidgetAction | null }>,
    handle: (action: DoseWidgetAction) => Promise<void>,
    report: (error: unknown) => void,
    abandon: (action: DoseWidgetAction) => Promise<void>,
    owner: object = takeAction,
) {
    let stopped = false;
    let draining = false;
    let requested = false;
    const release = async (finish: () => Promise<void>) => {
        await finish();
        if (unacknowledged.get(owner) === finish) unacknowledged.delete(owner);
    };
    const kick = () => {
        requested = true;
        if (stopped || draining) return;
        draining = true;
        void (async () => {
            try {
                while (requested && !stopped) {
                    requested = false;
                    const previous = unacknowledged.get(owner);
                    if (previous) await release(previous);
                    if (stopped) return;
                    const { action } = await takeAction();
                    if (!action) continue;
                    let finish = () => abandon(action);
                    if (!stopped) {
                        try {
                            await handle(action);
                            requested = true;
                            continue;
                        } catch (error) {
                            if (error instanceof DoseWidgetAcknowledgementError && error.token === action.token)
                                finish = error.retry;
                            else report(error);
                        }
                    }
                    // Retry the acknowledgement on the next signal if the bridge is unavailable.
                    // The save or edit may already have completed, so never replay the handler.
                    unacknowledged.set(owner, finish);
                    await release(finish);
                    requested = true;
                }
            } catch (error) {
                // The session has already reported the outcome of an acknowledgement failure.
                if (!(error instanceof DoseWidgetAcknowledgementError)) report(error);
            } finally {
                draining = false;
                if (requested && !stopped) kick();
            }
        })();
    };
    return {
        kick,
        stop() {
            stopped = true;
        },
    };
}

export function attachDoseWidgetEvents(
    port: {
        listen(onSignal: () => void): Promise<() => Promise<void>>;
        takeAction(): Promise<{ action: DoseWidgetAction | null }>;
        finishAction(input: { token: string; returnToLauncher: boolean }): Promise<void>;
    },
    handle: (action: DoseWidgetAction) => Promise<void>,
    report: (error: unknown) => void,
) {
    const drain = createDoseWidgetDrain(
        () => port.takeAction(),
        handle,
        report,
        action => port.finishAction({ token: action.token, returnToLauncher: false }),
        port,
    );
    let stopped = false;
    let removeListener: (() => Promise<void>) | undefined;
    void Promise.resolve()
        .then(async () => {
            if (stopped) return;
            const remove = await port.listen(drain.kick);
            if (stopped) await remove();
            else {
                removeListener = remove;
                drain.kick();
            }
        })
        .catch(report);
    return () => {
        if (stopped) return;
        stopped = true;
        drain.stop();
        void removeListener?.().catch(report);
    };
}
