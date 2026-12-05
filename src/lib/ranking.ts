/**
 * Member ranking for one batch, worked out exactly the way the client app does it
 * (Client dashboard/src/App.jsx: the home-screen leaderboard and the Board page), so
 * the admin sees the same order the members see.
 *
 * Rule: more points ranks higher. On equal points, whoever's last point-earning
 * entry is earlier ranks higher ("reached that total first"). A member with nothing
 * counted goes below anyone who has something. If neither has anything, or the
 * times are identical, they keep the default list order.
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
    lastAt: number | null;
    entries: RankEntry[];
}

const DAY_MS = 1000 * 60 * 60 * 24;
const idOf = (e: any) => e?.rowKey || e?.RowKey || e?.id;
const timeOf = (s: string | undefined) => {
    const t = new Date(s || "").getTime();
    return Number.isNaN(t) ? null : t;
};

export const compareRows = (a: RankRow, b: RankRow) => {
    if (b.points !== a.points) return b.points - a.points;
    if (a.lastAt === null && b.lastAt === null) return 0;
    if (a.lastAt === null) return 1;
    if (b.lastAt === null) return -1;
    return a.lastAt - b.lastAt;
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
        lastAt: null,
        entries: [],
    }));
    const byId = new Map(rows.map(r => [r.id, r]));

    const add = (row: RankRow, e: RankEntry) => {
        row.entries.push(e);
        row.points += e.points;
        if (e.kind === "Task") { row.taskPoints += e.points; row.taskCount++; }
        else if (e.kind === "Card") { row.cardPoints += e.points; row.cardCount++; }
        else { row.awardPoints += e.points; row.awardCount++; }
        if (e.at !== null && (row.lastAt === null || e.at > row.lastAt)) row.lastAt = e.at;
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

    rows.forEach(r => r.entries.sort((x, y) => (x.at ?? 0) - (y.at ?? 0)));
    return rows.sort(compareRows);
}

export const formatTime = (t: number | null) =>
    t === null
        ? "—"
        : new Date(t).toLocaleString(undefined, {
              day: "numeric", month: "short", hour: "numeric", minute: "2-digit", second: "2-digit",
          });

/** Plain-language reason for the row at `index` sitting where it does. */
export function explainRank(rows: RankRow[], index: number): string {
    const r = rows[index];
    const pts = (n: number) => `${n} pt${Math.abs(n) === 1 ? "" : "s"}`;
    const tieText = (higher: RankRow, lower: RankRow, higherIsMe: boolean) => {
        const other = higherIsMe ? lower : higher;
        if (higher.lastAt === null && lower.lastAt === null || higher.lastAt === lower.lastAt) {
            return `Tied with ${other.name} on ${pts(r.points)}${r.lastAt === null ? " and neither has earned anything yet" : " at the same moment"}, so the order between them is the default list order.`;
        }
        if (higherIsMe) {
            return lower.lastAt === null
                ? `Tied with ${other.name} on ${pts(r.points)}, but ranked higher because ${other.name} has nothing counted yet.`
                : `Tied with ${other.name} on ${pts(r.points)}. Ranked higher because ${r.name} reached it first (${formatTime(higher.lastAt)} vs ${formatTime(lower.lastAt)}).`;
        }
        return higher.lastAt !== null && lower.lastAt === null
            ? `Tied with ${other.name} on ${pts(r.points)}, but ranked lower because nothing is counted for them yet.`
            : `Tied with ${other.name} on ${pts(r.points)}. Ranked lower because ${other.name} reached it first (${formatTime(higher.lastAt)} vs ${formatTime(lower.lastAt)}).`;
    };

    if (index > 0) {
        const above = rows[index - 1];
        if (above.points === r.points) return tieText(above, r, false);
        const nothing = r.entries.length === 0 ? " Nothing counted for them yet." : "";
        return `${pts(above.points - r.points)} behind #${index} ${above.name} (${r.points} vs ${above.points}).${nothing}`;
    }
    const below = rows[1];
    if (r.entries.length === 0 && r.points === 0) return "Top of the list, but nobody has points yet.";
    if (!below) return `Only member ranked, with ${pts(r.points)}.`;
    if (below.points === r.points) return tieText(r, below, true);
    return `Most points: ${pts(r.points - below.points)} ahead of #2 ${below.name} (${r.points} vs ${below.points}).`;
}
