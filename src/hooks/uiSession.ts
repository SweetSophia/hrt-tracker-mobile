import type { DoseReminderOpen } from '../platform/contracts/doseReminders';
import type { RecordScope } from '../records/scope';
import type { NavigationSession, ViewKey } from './useAppNavigation';

export type EncryptedExport = { readonly status: 'saving' } | { readonly status: 'saved'; readonly password: string };
export class ReminderScheduleSession {
    private order = 0;
    private accepted: { order: number; signature: string | null; partial: boolean } = {
        order: 0,
        signature: null,
        partial: false,
    };

    nextOrder(): number {
        return ++this.order;
    }

    remember(order: number, signature: string | null, partial = false): void {
        if (order > this.accepted.order) this.accepted = { order, signature, partial };
    }

    hasAccepted(signature: string): boolean {
        return this.accepted.signature === signature;
    }

    hasPartial(signature: string): boolean {
        return this.hasAccepted(signature) && this.accepted.partial;
    }

    reset(): void {
        this.remember(this.nextOrder(), null);
    }
}

type ReminderReviewEntry = {
    readonly target: DoseReminderOpen;
    readonly saveStatus?: 'saving' | 'failed';
};

class ReminderReviewSession {
    private scope?: RecordScope;
    private readonly queue: ReminderReviewEntry[] = [];
    private readonly pendingPlanWrites = new Map<string, Promise<boolean>>();
    private readonly listeners = new Set<() => void>();

    getSnapshot = (): ReminderReviewEntry | undefined => this.queue[0];
    subscribe = (listener: () => void) => {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    };

    setScope(scope: RecordScope | undefined): void {
        // A refresh gets a new controller identity for the same record scope.
        if (
            this.scope?.backend === scope?.backend &&
            this.scope?.owner === scope?.owner &&
            this.scope?.mode === scope?.mode
        )
            return;

        this.scope = scope;
        this.pendingPlanWrites.clear();
        if (!this.queue.length) return;
        this.queue.length = 0;
        this.emit();
    }

    enqueue(target: DoseReminderOpen): void {
        if (this.queue.some(entry => entry.target.token === target.token)) return;
        this.queue.push({ target });
        if (this.queue.length === 1) this.emit();
    }

    replaceHead(expected: ReminderReviewEntry, next?: ReminderReviewEntry): boolean {
        // Entry identity fences a completion even if the same token is queued again.
        if (this.queue[0] !== expected) return false;
        if (next) this.queue[0] = next;
        else this.queue.shift();
        this.emit();
        return true;
    }

    runPlanWrite(id: string, save: () => Promise<boolean>, { joinPending = true } = {}): Promise<boolean> {
        const pending = this.pendingPlanWrites.get(id);
        // An edited amount needs its own write receipt, even if a quick log is already saving.
        if (pending) return joinPending ? pending : Promise.resolve(false);
        const write = save().finally(() => {
            if (this.pendingPlanWrites.get(id) === write) this.pendingPlanWrites.delete(id);
        });
        this.pendingPlanWrites.set(id, write);
        return write;
    }

    private emit(): void {
        for (const listener of this.listeners) listener();
    }
}

/** The current export lives in memory until this screen or the offline app closes. */
export class EncryptedExportSession {
    private result: EncryptedExport | undefined;
    private listeners = new Set<() => void>();

    getSnapshot = () => this.result;
    subscribe = (listener: () => void) => {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    };
    replace(expected: EncryptedExport | undefined, result?: EncryptedExport) {
        if (this.result !== expected) return false;
        this.result = result;
        for (const listener of this.listeners) listener();
        return true;
    }
}

/** In-memory UI state retained across screen and record-boundary remounts. */
export class UiSession {
    readonly offlineExport = new EncryptedExportSession();
    readonly reminderSchedule = new ReminderScheduleSession();
    readonly reminderReview = new ReminderReviewSession();
    private navigation: NavigationSession | null = null;
    private onboardingStep = 0;
    private afterSignIn: ViewKey | null = null;
    getNavigation() {
        return this.navigation;
    }
    setNavigation(value: NavigationSession) {
        this.navigation = value;
    }
    getOnboardingStep() {
        return this.onboardingStep;
    }
    setOnboardingStep(value: number) {
        this.onboardingStep = value;
    }
    getAfterSignIn() {
        return this.afterSignIn;
    }
    setAfterSignIn(value: ViewKey | null) {
        this.afterSignIn = value;
    }
}
