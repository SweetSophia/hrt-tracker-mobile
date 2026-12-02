import type { DoseWidgetAction, WidgetMutation, WidgetResult } from '../utils/doseWidgets';
import { DoseWidgetAcknowledgementError } from './doseWidgetPublisher';
import { widgetTakenAt } from './doseWidgetTime';

export type DoseWidgetNotice = 'blocked' | 'stale' | 'failed' | 'refresh' | 'unavailable';
export type DoseWidgetRecordResult = 'accepted' | 'invalid' | 'inactive';

export interface DoseWidgetReviewModel {
    token: string;
    key: string;
    slot: string;
    name: string;
    day: string;
    defaultTime: string;
}

export interface WidgetDescription {
    name: string;
    day: string;
    scheduledTime: string;
    needsReview: boolean;
    eventId?: string;
}

export interface DoseWidgetBridge {
    isReady(): boolean;
    isBlocked(): boolean;
    describe(target: { key: string; slot: string }): WidgetDescription | null;
    mutate(mutation: WidgetMutation): Promise<WidgetResult>;
    publishConfirmed(): Promise<void>;
    openEdit(eventId: string): void;
    finish(token: string, returnToLauncher: boolean): Promise<void>;
    onReview(review: DoseWidgetReviewModel | null): void;
    onNotice(notice: DoseWidgetNotice | null): void;
    onSaving(saving: boolean): void;
}

type Decision = { type: 'close' } | { type: 'stale' } | { type: 'skip' } | { type: 'record'; takenAt: number };
type Completion = {
    token: string;
    returnToLauncher: boolean;
    acknowledgement: 'pending' | 'retry' | 'done';
    /** A retry can update the notice only until a separate outcome or publication replaces it. */
    ownsNotice: boolean;
};

/** Turns a drained widget action into one mutation, the history editor, or a review. */
export class DoseWidgetSession {
    private completion: Completion | null = null;
    private readonly readyWaiters: (() => void)[] = [];
    private review: DoseWidgetReviewModel | null = null;
    private decide: ((decision: Decision) => void) | null = null;
    private stopped = false;
    private saving = false;

    private current!: DoseWidgetBridge;
    connect(bridge: DoseWidgetBridge) {
        this.current = bridge;
        if (bridge.isReady()) this.ready();
    }

    ready() {
        const pending = this.readyWaiters.splice(0);
        for (const resolve of pending) resolve();
    }

    /** A discarded effect stops the session; the replacement effect starts it again. */
    restart() {
        this.stopped = false;
    }

    stop() {
        this.stopped = true;
        this.ready();
        this.decide?.({ type: 'close' });
    }

    reportUnavailable() {
        this.replaceNotice('unavailable');
    }

    record(time: string): DoseWidgetRecordResult {
        if (!this.review || !this.decide || this.saving) return 'inactive';
        const fresh = this.current.describe(this.review);
        if (!fresh?.needsReview || fresh.day !== this.review.day) {
            this.resolve({ type: 'stale' });
            return 'inactive';
        }
        const takenAt = widgetTakenAt(fresh.day, time, Date.now());
        if (takenAt === null) return 'invalid';
        this.saving = true;
        this.current.onSaving(true);
        this.resolve({ type: 'record', takenAt });
        return 'accepted';
    }

    skip() {
        if (!this.review || !this.decide || this.saving) return;
        const fresh = this.current.describe(this.review);
        if (!fresh?.needsReview) {
            this.resolve({ type: 'stale' });
            return;
        }
        this.saving = true;
        this.current.onSaving(true);
        this.resolve({ type: 'skip' });
    }

    close() {
        if (!this.decide || this.saving) return;
        this.resolve({ type: 'close' });
    }

    async accept(action: DoseWidgetAction) {
        if (this.completion?.token === action.token) {
            await this.acknowledge(this.completion);
            return;
        }
        try {
            await this.untilReady();
            if (this.stopped) {
                await this.finish(action.token, false);
                return;
            }
            const bridge = this.current;
            if (!bridge.isReady()) {
                await this.finish(action.token, false, 'stale');
                return;
            }
            if (bridge.isBlocked()) {
                await this.finish(action.token, false, 'blocked');
                return;
            }
            if (action.kind === 'edit') {
                await this.edit(action);
                return;
            }
            if (action.kind === 'review') {
                const described = bridge.describe(action);
                if (!described?.needsReview || !described.day) {
                    await this.finish(action.token, false, 'stale');
                    return;
                }
                await this.openReview(action, described);
                return;
            }
            if (action.kind === 'undo') {
                if (!action.eventId) {
                    await this.finish(action.token, false, 'stale');
                    return;
                }
                await this.commit(action, {
                    key: action.key,
                    slot: action.slot,
                    kind: 'undo',
                    eventId: action.eventId,
                });
                return;
            }
            await this.commit(action, { key: action.key, slot: action.slot, kind: 'log' });
        } catch (error) {
            if (error instanceof DoseWidgetAcknowledgementError || this.completion?.token === action.token) throw error;
            await this.finish(action.token, false, 'failed');
        }
    }

    private resolve(decision: Decision) {
        const decide = this.decide;
        this.decide = null;
        decide?.(decision);
    }

    private replaceNotice(notice: DoseWidgetNotice | null) {
        if (this.completion) this.completion.ownsNotice = false;
        this.current.onNotice(notice);
    }

    private async untilReady() {
        while (!this.current.isReady() && !this.stopped) {
            await new Promise<void>(resolve => this.readyWaiters.push(resolve));
        }
    }

    private async edit(action: DoseWidgetAction) {
        const described = this.current.describe(action);
        if (!action.eventId || described?.eventId !== action.eventId) {
            await this.finish(action.token, false, 'stale');
            return;
        }
        this.current.openEdit(action.eventId);
        await this.finish(action.token, false);
    }

    private async openReview(action: DoseWidgetAction, described: WidgetDescription) {
        const review: DoseWidgetReviewModel = {
            token: action.token,
            key: action.key,
            slot: action.slot,
            name: described.name,
            day: described.day,
            defaultTime:
                widgetTakenAt(described.day, described.scheduledTime, Date.now()) !== null
                    ? described.scheduledTime
                    : '',
        };
        this.review = review;
        this.replaceNotice(null);
        this.current.onReview(review);
        const decision = await new Promise<Decision>(resolve => {
            this.decide = resolve;
        });
        this.review = null;
        this.current.onReview(null);
        if (decision.type === 'close' || this.stopped) {
            this.saving = false;
            this.current.onSaving(false);
            await this.finish(action.token, false);
            return;
        }
        if (decision.type === 'stale') {
            this.saving = false;
            this.current.onSaving(false);
            await this.finish(action.token, false, 'stale');
            return;
        }
        await this.commit(
            action,
            decision.type === 'skip'
                ? { key: action.key, slot: action.slot, kind: 'skip' }
                : { key: action.key, slot: action.slot, kind: 'record-earlier', takenAt: decision.takenAt },
        );
    }

    private async commit(action: DoseWidgetAction, mutation: WidgetMutation) {
        if (this.stopped) {
            this.saving = false;
            this.current.onSaving(false);
            await this.finish(action.token, false);
            return;
        }
        const scope = this.current;
        this.saving = true;
        scope.onSaving(true);
        let result: WidgetResult;
        try {
            result = await scope.mutate(mutation);
        } catch {
            result = 'failed';
        }
        if (result === 'review') {
            this.saving = false;
            scope.onSaving(false);
            const described = scope.describe(action);
            if (!described?.needsReview || !described.day) {
                await this.finish(action.token, false, 'stale');
                return;
            }
            await this.openReview(action, described);
            return;
        }
        if (result !== 'saved') {
            this.saving = false;
            scope.onSaving(false);
            await this.finish(action.token, false, result === 'stale' ? 'stale' : 'failed');
            return;
        }
        try {
            await scope.publishConfirmed();
        } catch {
            this.saving = false;
            scope.onSaving(false);
            await this.finish(action.token, false, 'refresh');
            return;
        }
        this.saving = false;
        scope.onSaving(false);
        await this.finish(action.token, true);
    }

    private async finish(token: string, returnToLauncher: boolean, notice?: DoseWidgetNotice) {
        const completion: Completion = { token, returnToLauncher, acknowledgement: 'pending', ownsNotice: !notice };
        this.completion = completion;
        if (this.review?.token === token) {
            this.review = null;
            this.current.onReview(null);
        }
        this.current.onNotice(notice ?? null);
        await this.acknowledge(completion);
    }

    private async acknowledge(completion: Completion) {
        if (completion.acknowledgement === 'done') return;
        try {
            await this.current.finish(completion.token, completion.returnToLauncher);
        } catch (cause) {
            if (completion.acknowledgement === 'pending') {
                completion.acknowledgement = 'retry';
                if (this.completion === completion && completion.ownsNotice)
                    this.current.onNotice(completion.returnToLauncher ? 'refresh' : 'unavailable');
            }
            throw new DoseWidgetAcknowledgementError(completion.token, () => this.acknowledge(completion), cause);
        }
        if (completion.acknowledgement === 'retry' && this.completion === completion && completion.ownsNotice)
            this.replaceNotice(null);
        completion.acknowledgement = 'done';
    }
}
