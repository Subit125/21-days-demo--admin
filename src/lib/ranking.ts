/**
 * Member ranking for one batch, worked out exactly the way the client app does it
 * (Client dashboard/src/App.jsx: the home-screen leaderboard and the Board page), so
 * the admin sees the same order the members see.
 *
 * Rule, applied in order, each step only when everything before it is equal:
 *   1. more points
 *   1b. OVERALL ranking only: more days finished in that day's top 3 ("top-3 days").
 *       Each day is ranked by that day's points, then the steps below for that day.
 *       Only members with points that day can place.
 *   2. earlier AVERAGE upload time of the point-earning uploads (tasks and cards)
 *   3. earlier LAST upload (finished first)
 *   4. earlier FIRST upload (started first)
 *   5. still equal: the same rank number (e.g. #4, #4, then #6)
 * Upload time is when the member uploaded, never when the admin approved. Manual
 * awards add points but have no upload time, so they never affect steps 2-4.
 * Someone with points but no uploads goes below anyone in their tie who has uploads.
 */
import { awardBelongsToBatch } from "@/lib/points";

export type Timeframe = "overall" | "week" | "day";

export interface RankEntry {
    kind: "Task" | "Card" | "Award";
    title: string;
    points: number;
    day: number;
    at: number | null; // upload time (submissions) or grant time (awards), ms
}

export interface RankRow {
    id: string;
    name: string;
    email: string;
    team: string;
    deactivated: boolean;
    points: number;
    taskPoints: number; taskCount: number;
    cardPoints: number; cardCount: number;
    awardPoints: number; awardCount: number;
    avgAt: number | null;   // average upload time (ms)
    lastAt: number | null;  // last upload
    firstAt: number | null; // first upload
    rank: number;           // shared when every step is equal
    topDays: number | null; // overall only: days finished in that day's top 3
    topDayList: { day: number; rank: number }[];
    entries: RankEntry[];
}

const DAY_MS = 1000 * 60 * 60 * 24;
const idOf = (e: any) => e?.rowKey || e?.RowKey || e?.id;
const timeOf = (s: string | undefined) => {
    const t = new Date(s || "").getTime();
    return Number.isNaN(t) ? null : t;
};

export const TIE_STEPS = ["avgAt", "lastAt", "firstAt"] as const;

type Comparable = Pick<RankRow, "points" | "avgAt" | "lastAt" | "firstAt"> & { topDays?: number | null };

export const compareRows = (a: Comparable, b: Comparable) => {
    if (b.points !== a.points) return b.points - a.points;
    const ta = a.topDays ?? null, tb = b.topDays ?? null;
    if (ta !== null && tb !== null && ta !== tb) return tb - ta;
    for (const k of TIE_STEPS) {
        const x = a[k], y = b[k];
        if (x === y) continue;
        if (x === null) return 1;
        if (y === null) return -1;
        return x - y;
    }
    return 0;
};

/** Which step decided the order between two rows (0 = points, 1-3 = TIE_STEPS, 9 = top-3 days, -1 = fully equal). */
const decidingStep = (a: RankRow, b: RankRow) => {
    if (a.points !== b.points) return 0;
    if (a.topDays !== null && b.topDays !== null && a.topDays !== b.topDays) return 9;
    for (let i = 0; i < TIE_STEPS.length; i++) if (a[TIE_STEPS[i]] !== b[TIE_STEPS[i]]) return i + 1;
    return -1;
};

export function buildRanking(opts: {
    batch: any;
    profiles: any[];
    tasks: any[];
    flashcards: any[];
    submissions: any[];
    awards: any[];
    timeframe: Timeframe;
    period: number; // the day or week number; ignored for overall
}): RankRow[] {
    const { batch, profiles, tasks, flashcards, submissions, awards, timeframe, period } = opts;
    const batchId = idOf(batch);
    // Same start the client Board uses for days of cards and awards.
    const batchStart = batch?.start_date ? new Date(batch.start_date) : new Date();
    const dayFromDate = (s: string | undefined) => {
        const t = new Date(s || "").getTime();
        return Math.max(1, Math.floor((t - batchStart.getTime()) / DAY_MS) + 1);
    };
    const inFrame = (day: number, week: number) =>
        timeframe === "overall" || (timeframe === "day" ? day === period : week === period);

    const members = (profiles || []).filter((p: any) => p.batch_id === batchId);
    const rows: RankRow[] = members.map((p: any) => ({
        id: idOf(p),
        name: p.name || p.email || "Unnamed",
        email: p.email || "",
        team: p.team_name || "Independent",
        deactivated: p.is_allowed === false,
        points: 0,
        taskPoints: 0, taskCount: 0,
        cardPoints: 0, cardCount: 0,
        awardPoints: 0, awardCount: 0,
        avgAt: null,
        lastAt: null,
        firstAt: null,
        rank: 0,
        topDays: null,
        topDayList: [],
        entries: [],
    }));
    const upload = new Map<string, { sum: number; count: number }>();
    const byId = new Map(rows.map(r => [r.id, r]));

    const add = (row: RankRow, e: RankEntry) => {
        row.entries.push(e);
        row.points += e.points;
        if (e.kind === "Task") { row.taskPoints += e.points; row.taskCount++; }
        else if (e.kind === "Card") { row.cardPoints += e.points; row.cardCount++; }
        else { row.awardPoints += e.points; row.awardCount++; }
        if (e.kind === "Award" || e.at === null) return;
        const u = upload.get(row.id) || { sum: 0, count: 0 };
        u.sum += e.at; u.count++;
        upload.set(row.id, u);
        if (row.lastAt === null || e.at > row.lastAt) row.lastAt = e.at;
        if (row.firstAt === null || e.at < row.firstAt) row.firstAt = e.at;
    };

    for (const s of submissions || []) {
        const row = byId.get(s.user_id || s.User_id);
        if (!row || (s.status || s.Status) !== "approved") continue;
        const tid = s.task_id || s.TaskId || s.Task_id;
        const fid = s.flashcard_id || s.FlashcardId || s.Flashcard_id;
        const at = timeOf(s.created_at || s.Timestamp);
        if (tid) {
            const t = (tasks || []).find((x: any) => idOf(x) === tid);
            if (!t || (t.batch_id || t.BatchId) !== batchId) continue;
            const pts = Number(t.points || t.Points) || 0;
            if (pts <= 0) continue;
            const day = Number(t.day || t.Day);
            const week = Number(t.week || t.Week) || Math.ceil(day / 7);
            if (inFrame(day, week)) add(row, { kind: "Task", title: t.title || "Task", points: pts, day, at });
        } else if (fid) {
            const f = (flashcards || []).find((x: any) => idOf(x) === fid);
            if (!f || (f.batch_id || f.BatchId) !== batchId) continue;
            const pts = Number(f.points || f.Points) || 0;
            if (pts <= 0) continue;
            const day = dayFromDate(s.created_at || s.Timestamp);
            if (inFrame(day, Math.ceil(day / 7))) add(row, { kind: "Card", title: f.title || "Card", points: pts, day, at });
        }
    }

    for (const a of awards || []) {
        const row = byId.get(a.user_id || a.User_id);
        if (!row || !awardBelongsToBatch(a, batchId, batch?.start_date ? new Date(batch.start_date) : null)) continue;
        const day = dayFromDate(a.created_at || a.Timestamp);
        if (!inFrame(day, Math.ceil(day / 7))) continue;
        add(row, {
            kind: "Award",
            title: a.reason || "Manual award",
            points: Number(a.points || a.Points) || 0,
            day,
            at: timeOf(a.created_at || a.Timestamp),
        });
    }

    rows.forEach(r => {
        r.entries.sort((x, y) => (x.at ?? 0) - (y.at ?? 0));
        const u = upload.get(r.id);
        r.avgAt = u ? u.sum / u.count : null;
    });
    if (timeframe === "overall") {
        // Rank every day that has points, and count each member's top-3 finishes.
        const days = [...new Set(rows.flatMap(r => r.entries.map(e => e.day)))].filter(d => Number.isFinite(d)).sort((x, y) => x - y);
        rows.forEach(r => { r.topDays = 0; });
        for (const d of days) {
            const daily = buildRanking({ ...opts, timeframe: "day", period: d }).filter(r => r.points > 0);
            for (const dr of daily) {
                if (dr.rank > 3) break;
                const row = byId.get(dr.id);
                if (row) { row.topDays = (row.topDays || 0) + 1; row.topDayList.push({ day: d, rank: dr.rank }); }
            }
        }
    }
    rows.sort(compareRows);
    rows.forEach((r, i) => { r.rank = i > 0 && compareRows(rows[i - 1], r) === 0 ? rows[i - 1].rank : i + 1; });
    return rows;
}

export const formatTime = (t: number | null) =>
    t === null
        ? "—"
        : new Date(t).toLocaleString(undefined, {
              day: "numeric", month: "short", hour: "numeric", minute: "2-digit", second: "2-digit",
          });

/** A duration as "2 h 5 min", "7 min 25 s" or "0.4 s". */
export const formatGap = (ms: number) => {
    if (ms < 1000) return `${(ms / 1000).toFixed(1)} s`;
    const s = Math.round(ms / 1000), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    return h ? `${h} h ${m} min` : m ? `${m} min ${sec} s` : `${sec} s`;
};

/** Plain-language reason for the row at `index` sitting where it does. */
export function explainRank(rows: RankRow[], index: number): string {
    const r = rows[index];
    const pts = (n: number) => `${n} pt${Math.abs(n) === 1 ? "" : "s"}`;
    const what = ["", "average upload time", "last upload", "first upload"];
    const field = TIE_STEPS;
    const tie = (higher: RankRow, lower: RankRow, meHigher: boolean) => {
        const other = meHigher ? lower : higher;
        const step = decidingStep(higher, lower);
        if (step === 9) {
            return `Tied with ${other.name} on ${pts(r.points)}. ${meHigher ? "Ranked higher" : "Ranked lower"} because ${higher.name} finished in the day's top 3 on more days (${higher.topDays} vs ${lower.topDays}).`;
        }
        if (step === -1) return `Same points${r.topDays !== null ? ", top-3 days" : ""}, average, last and first upload as ${other.name}, so they share rank #${r.rank}.`;
        const k = field[step - 1];
        const sameTop = r.topDays !== null ? ` and the same top-3 days (${r.topDays})` : "";
        const lead = step === 1 ? `Tied with ${other.name} on ${pts(r.points)}${sameTop}.` : `Same points${sameTop} and same ${what.slice(1, step).join(" and same ")} as ${other.name}.`;
        if (lower[k] === null) {
            return `${lead} ${meHigher ? "Ranked higher" : "Ranked lower"} because ${meHigher ? other.name : r.name} has no uploads counted.`;
        }
        if (step === 1) {
            return `${lead} ${meHigher ? "Ranked higher" : "Ranked lower"} because ${higher.name}'s uploads were on average ${formatGap((lower.avgAt as number) - (higher.avgAt as number))} earlier.`;
        }
        return `${lead} ${meHigher ? "Ranked higher" : "Ranked lower"} because ${higher.name} has the earlier ${what[step]} (${formatTime(higher[k])} vs ${formatTime(lower[k])}).`;
    };

    if (index > 0) {
        const above = rows[index - 1];
        if (above.points === r.points) return tie(above, r, false);
        const nothing = r.entries.length === 0 ? " Nothing counted for them yet." : "";
        return `${pts(above.points - r.points)} behind ${above.name} (${r.points} vs ${above.points}).${nothing}`;
    }
    const below = rows[1];
    if (r.entries.length === 0 && r.points === 0) return "Top of the list, but nobody has points yet.";
    if (!below) return `Only member ranked, with ${pts(r.points)}.`;
    if (below.points === r.points) return tie(r, below, true);
    return `Most points: ${pts(r.points - below.points)} ahead of ${below.name} (${r.points} vs ${below.points}).`;
}
