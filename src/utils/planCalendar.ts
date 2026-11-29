import { DoseEvent } from '../../logic';
import { PlanItem, matchesItem, planStatus } from './plan';
import {
    followingPlanDay,
    handledPlanSlots,
    localPlanDay,
    nextClockSlot,
    planAgenda,
    planClockSeries,
    planScheduleOn,
} from './planOccurrences';

/**
 * The plan as a calendar file (RFC 5545), for the calendar app on the phone
 * to remind the person when each dose is due: the app itself can't wake a
 * phone up, but the calendar already does, without a server or an account.
 * One repeating event per chosen dose time. Untimed plans use their usual
 * inferred time (9:00 without a log).
 * Event UIDs identify corresponding reminders across exports. If old
 * reminders remain after importing an updated file, remove them in the calendar app.
 */
export interface CalendarText {
    /** What the reminder is called: the plan row's own wording. */
    title: (item: PlanItem) => string;
    /** The line inside every reminder. */
    note: string;
}

const pad = (n: number) => String(n).padStart(2, '0');
/** A floating local time: the reminder rings at 20:57 wherever the phone is. */
const local = (d: Date) =>
    `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}T${pad(d.getHours())}${pad(d.getMinutes())}00`;
const utc = (d: Date) =>
    d
        .toISOString()
        .replace(/[-:]/g, '')
        .replace(/\.\d{3}/, '');
const text = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');

/** The id becomes part of a UID line, so encode it rather than letting CR/LF start a new property. */
const calendarUidPart = (id: string) => {
    try {
        return encodeURIComponent(id);
    } catch {
        // A malformed UTF-16 string (lone surrogate) makes encodeURIComponent throw.
        return encodeURIComponent(id.replace(/[\uD800-\uDFFF]/g, '\uFFFD'));
    }
};

/** Lines of more than 75 bytes are folded onto continuation lines that start with a space. */
function fold(line: string): string {
    const enc = new TextEncoder();
    if (enc.encode(line).length <= 75) return line;
    const parts: string[] = [];
    let cur = '';
    let bytes = 0;
    for (const ch of line) {
        const b = enc.encode(ch).length;
        if (bytes + b > (parts.length ? 74 : 75)) {
            parts.push(cur);
            cur = '';
            bytes = 0;
        }
        cur += ch;
        bytes += b;
    }
    parts.push(cur);
    return parts.join('\r\n ');
}

const dayStart = (ms: number) => {
    const d = new Date(ms);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
};

/** `days` on from a time by the clock on the wall, so a change to or from
 *  summer time doesn't move the hour: 3.5 days from Monday 09:00 is Thursday
 *  21:00 either way. */
const later = (d: Date, days: number) => {
    const next = new Date(d);
    next.setDate(next.getDate() + Math.floor(days));
    next.setHours(next.getHours() + Math.round((days % 1) * 24));
    return next;
};

/** When the first reminder for an item should ring, and at what time of day the rest follow. */
function firstDose(item: PlanItem, events: DoseEvent[], nowMs: number): Date {
    const nowH = nowMs / 3600000;
    const taken = events.filter(e => matchesItem(item, e) && e.timeH <= nowH).map(e => e.timeH * 3600000);
    const last = taken.length ? Math.max(...taken) : null;
    // The next dose comes round at the time of day the rhythm brings it to:
    // the last one's, or twelve hours on for a patch changed every 3.5 days.
    const due = last !== null ? later(new Date(last), item.everyDays > 1 ? item.everyDays : 0) : null;
    const status = planStatus(item, events, nowH);
    const today = dayStart(nowMs);
    let day: number;
    if (status.kind === 'due') day = today;
    else if (status.kind === 'rest') day = dayStart(status.nextH * 3600000);
    // Taken today: tomorrow, or the day the rhythm comes round to, counted as
    // the plan counts it.
    else day = due && item.everyDays > 1 ? dayStart(due.getTime()) : dayStart(today + 25 * 3600000);
    const first = new Date(day);
    first.setHours(due ? due.getHours() : 9, due ? due.getMinutes() : 0, 0, 0);
    return first;
}

interface CalendarSeries {
    start: string;
    rule?: string;
    key?: string;
    excluded?: string[];
}

function untimedSeries(item: PlanItem, events: DoseEvent[], nowMs: number): { start: Date; rule: string }[] {
    const first = firstDose(item, events, nowMs);
    if (item.everyDays <= 1) {
        // Spread the doses around the logged time on the first due day.
        const count = Math.max(1, item.timesPerDay);
        const from = first.getHours() * 60 + first.getMinutes();
        return Array.from({ length: count }, (_, index) => {
            const start = new Date(first);
            start.setHours(0, (from + Math.round((index * 1440) / count)) % 1440, 0, 0);
            return { start, rule: 'FREQ=DAILY' };
        });
    }
    if (Math.abs(item.everyDays * 2 - Math.round(item.everyDays * 2)) < 1e-9 && item.everyDays % 1 !== 0) {
        const rule = `FREQ=DAILY;INTERVAL=${Math.round(item.everyDays * 2)}`;
        return [
            { start: first, rule },
            { start: later(first, item.everyDays), rule },
        ];
    }
    return [{ start: first, rule: `FREQ=DAILY;INTERVAL=${Math.max(1, Math.round(item.everyDays))}` }];
}

const localSlot = (day: string, time: string) => `${day.replace(/-/g, '')}T${time.replace(':', '')}00`;

function timedSeries(item: PlanItem, events: DoseEvent[], nowMs: number): CalendarSeries[] {
    const latest = item.schedule?.[item.schedule.length - 1];
    if (!latest) return [];
    const today = localPlanDay(nowMs);
    const firstDay = latest.effectiveOn > today ? latest.effectiveOn : today;
    const todayRows = planAgenda(item, events, nowMs)?.today ?? [];
    // Reminders for today follow the agenda. Later days account for pre-entered doses.
    const handled = new Set([
        ...handledPlanSlots(item, events, nowMs).filter(slot => slot.slice(0, 10) > today),
        ...todayRows.filter(row => row.ms < nowMs || row.status !== 'pending').map(row => row.slot),
    ]);
    const repeating = planClockSeries(latest).map((series): CalendarSeries => {
        let first = nextClockSlot(series, firstDay);
        while (handled.has(`${first.day}T${first.time}`)) {
            first = nextClockSlot(series, followingPlanDay(first.day));
        }
        const excluded = [...handled].flatMap(slot => {
            const day = slot.slice(0, 10);
            const time = slot.slice(11);
            return day > first.day && time === series.time && nextClockSlot(series, day).day === day
                ? [localSlot(day, time)]
                : [];
        });
        return {
            start: localSlot(first.day, first.time),
            rule: `FREQ=DAILY;INTERVAL=${series.intervalDays}`,
            excluded,
        };
    });
    // A pending edit takes effect at midnight. Export today's remaining old
    // appointments once, followed by the new repeating series.
    if (firstDay === today) return repeating;
    const remaining = todayRows
        .filter(row => row.ms >= nowMs && row.status === 'pending')
        .map(row => ({ start: localSlot(row.day, row.time), key: row.slot }));
    return [...repeating, ...remaining];
}

export function planToCalendar(plan: PlanItem[], events: DoseEvent[], words: CalendarText, nowMs = Date.now()): string {
    const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Oyama Tracker//Plan//EN', 'CALSCALE:GREGORIAN'];
    const stamp = utc(new Date(nowMs));
    for (const item of plan) {
        const title = words.title(item);
        const latest = item.schedule?.[item.schedule.length - 1];
        const series = timedSeries(item, events, nowMs);
        if (!latest?.clockTimes.length) {
            const effectiveMs = latest ? new Date(`${latest.effectiveOn}T00:00:00`).getTime() : nowMs;
            const legacy = untimedSeries(item, events, Math.max(nowMs, effectiveMs));
            series.unshift(...legacy.map(({ start, rule }) => ({ start: local(start), rule })));
        }
        const today = localPlanDay(nowMs);
        const active = planScheduleOn(item.schedule, today);
        if (active && !active.clockTimes.length && latest && latest.effectiveOn > today) {
            // Today's inferred reminders still apply until the pending revision starts.
            const current = { ...item, everyDays: active.everyDays, timesPerDay: active.timesPerDay };
            const remaining = untimedSeries(current, events, nowMs)
                .sort((a, b) => a.start.getTime() - b.start.getTime())
                // Number all of the day's inferred slots before dropping past ones.
                .map(({ start }, index) => ({ start, key: `${today}-inferred-${index}` }))
                .filter(({ start }) => start.getTime() >= nowMs && localPlanDay(start.getTime()) === today)
                .map(({ start, key }) => ({ start: local(start), key }));
            series.push(...remaining);
        }
        series.forEach((s, k) => {
            lines.push(
                'BEGIN:VEVENT',
                `UID:plan-${calendarUidPart(item.id)}-${s.key ? calendarUidPart(s.key) : k}@oyama-tracker`,
                `DTSTAMP:${stamp}`,
                `DTSTART:${s.start}`,
                'DURATION:PT15M',
                ...(s.rule ? [`RRULE:${s.rule}`] : []),
                ...(s.excluded ?? []).map(date => `EXDATE:${date}`),
                `SUMMARY:${text(title)}`,
                `DESCRIPTION:${text(words.note)}`,
                'TRANSP:TRANSPARENT',
                'BEGIN:VALARM',
                'ACTION:DISPLAY',
                `DESCRIPTION:${text(title)}`,
                'TRIGGER:PT0M',
                'END:VALARM',
                'END:VEVENT',
            );
        });
    }
    lines.push('END:VCALENDAR');
    return lines.map(fold).join('\r\n') + '\r\n';
}
