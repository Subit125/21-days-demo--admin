"use client";
import { Fragment, useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronRight, RefreshCw, Trophy, AlertCircle } from "lucide-react";
import { getAllEntities, TABLES } from "@/lib/azureDb";
import { getBatchTotalDays } from "@/lib/batchDays";
import { buildRanking, explainRank, formatTime, Timeframe } from "@/lib/ranking";

/**
 * Per-batch ranking with the reason each member sits where they do. Uses the same
 * rule as the client app (lib/ranking.ts), so this order matches what members see.
 */
export function Rankings() {
    const [data, setData] = useState<null | { profiles: any[]; tasks: any[]; flashcards: any[]; submissions: any[]; awards: any[] }>(null);
    const [batchId, setBatchId] = useState("");
    const [timeframe, setTimeframe] = useState<Timeframe>("overall");
    const [period, setPeriod] = useState(1);
    const [open, setOpen] = useState<string | null>(null);
    const [isLoading, setIsLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [loadedAt, setLoadedAt] = useState<number | null>(null);

    const load = async () => {
        setIsLoading(true);
        setError(null);
        try {
            const [profiles, tasks, flashcards, submissions, awards] = await Promise.all([
                getAllEntities(TABLES.PROFILES),
                getAllEntities(TABLES.TASKS),
                getAllEntities(TABLES.FLASHCARDS),
                getAllEntities(TABLES.SUBMISSIONS),
                getAllEntities(TABLES.MANUAL_AWARDS),
            ]);
            setData({ profiles: profiles || [], tasks: tasks || [], flashcards: flashcards || [], submissions: submissions || [], awards: awards || [] });
            setLoadedAt(Date.now());
        } catch (e: any) {
            setError(e?.message || "Could not load the ranking data.");
        } finally {
            setIsLoading(false);
        }
    };
    useEffect(() => { load(); }, []);

    const batches = useMemo(
        () => (data?.flashcards || []).filter((e: any) => e.partitionKey === "CONFIG_BATCH" || e.PartitionKey === "CONFIG_BATCH"),
        [data]
    );
    const batch = batches.find((b: any) => (b.rowKey || b.RowKey) === batchId);
    const totalDays = getBatchTotalDays(batch);
    const totalWeeks = Math.ceil(totalDays / 7);

    // Start each batch on the day/week it is on now, like the client Board does.
    const currentDay = useMemo(() => {
        if (!batch?.start_date) return 1;
        const start = new Date(batch.start_date);
        const days = Math.floor((Date.now() - start.getTime()) / 86400000) + 1;
        return Math.max(1, Math.min(totalDays, days));
    }, [batch, totalDays]);

    const pickBatch = (id: string) => {
        setBatchId(id);
        setOpen(null);
        setTimeframe("overall");
    };
    const pickTimeframe = (tf: Timeframe) => {
        setTimeframe(tf);
        setOpen(null);
        setPeriod(tf === "week" ? Math.ceil(currentDay / 7) : currentDay);
    };

    const rows = useMemo(() => {
        if (!data || !batch) return [];
        return buildRanking({ batch, ...data, timeframe, period });
    }, [data, batch, timeframe, period]);

    const card: React.CSSProperties = {
        background: "white", padding: "32px", borderRadius: "32px",
        border: "1px solid rgba(83,55,43,0.05)", boxShadow: "0 1px 2px rgba(0,0,0,0.03)",
    };
    const label: React.CSSProperties = {
        fontSize: "10px", fontWeight: 900, letterSpacing: "0.1em", textTransform: "uppercase", color: "rgba(83,55,43,0.4)",
    };
    const select: React.CSSProperties = {
        width: "100%", marginTop: "8px", padding: "14px", background: "#fcfaf5", border: "none",
        borderRadius: "16px", color: "#53372b", fontSize: "14px", fontWeight: 600, cursor: "pointer",
    };
    const pill = (active: boolean): React.CSSProperties => ({
        padding: "10px 18px", borderRadius: "9999px", border: "none", cursor: "pointer", fontSize: "11px", fontWeight: 800,
        background: active ? "#9f4022" : "#fcfaf5", color: active ? "white" : "rgba(83,55,43,0.6)",
    });
    const th: React.CSSProperties = { ...label, textAlign: "left", padding: "10px 12px", whiteSpace: "nowrap" };
    const td: React.CSSProperties = { padding: "14px 12px", fontSize: "13px", color: "#53372b", verticalAlign: "top", borderTop: "1px solid rgba(83,55,43,0.06)" };

    return (
        <div className="space-y-8">
            <div style={card}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "12px", flexWrap: "wrap", marginBottom: "24px" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
                        <Trophy size={20} color="#9f4022" />
                        <div>
                            <h2 style={{ fontSize: "16px", fontWeight: 900, color: "#53372b", margin: 0 }}>Batch rankings</h2>
                            <p style={{ fontSize: "12px", color: "rgba(83,55,43,0.5)", margin: "4px 0 0" }}>
                                The same order members see. More points ranks higher. On equal points: Overall uses more days in that day's top 3 first; then earlier average upload time, earlier last upload, earlier first upload. Fully equal members share a rank.
                            </p>
                        </div>
                    </div>
                    <button onClick={load} disabled={isLoading} style={{ ...pill(false), display: "flex", alignItems: "center", gap: "6px" }}>
                        <RefreshCw size={12} className={isLoading ? "animate-spin" : ""} /> Refresh
                    </button>
                </div>

                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "16px" }}>
                    <div>
                        <span style={label}>Batch</span>
                        <select value={batchId} onChange={(e) => pickBatch(e.target.value)} disabled={isLoading && !data} style={select}>
                            <option value="">{isLoading && !data ? "Loading batches…" : "Choose a batch…"}</option>
                            {batches.map((b: any) => (
                                <option key={b.rowKey || b.RowKey} value={b.rowKey || b.RowKey}>
                                    {b.name || b.rowKey || b.RowKey} ({getBatchTotalDays(b)} days)
                                </option>
                            ))}
                        </select>
                    </div>
                    {batch && (
                        <div>
                            <span style={label}>Timeframe</span>
                            <div style={{ display: "flex", gap: "8px", marginTop: "8px", flexWrap: "wrap" }}>
                                <button style={pill(timeframe === "overall")} onClick={() => pickTimeframe("overall")}>Overall</button>
                                <button style={pill(timeframe === "week")} onClick={() => pickTimeframe("week")}>Weekly</button>
                                <button style={pill(timeframe === "day")} onClick={() => pickTimeframe("day")}>Daily</button>
                            </div>
                        </div>
                    )}
                    {batch && timeframe !== "overall" && (
                        <div>
                            <span style={label}>{timeframe === "week" ? "Week" : "Day"}</span>
                            <select value={period} onChange={(e) => { setPeriod(Number(e.target.value)); setOpen(null); }} style={select}>
                                {Array.from({ length: timeframe === "week" ? totalWeeks : totalDays }, (_, i) => i + 1).map(n => (
                                    <option key={n} value={n}>{timeframe === "week" ? "Week" : "Day"} {n}</option>
                                ))}
                            </select>
                        </div>
                    )}
                </div>
                {error && (
                    <p style={{ marginTop: "16px", color: "#dc2626", fontSize: "12px", display: "flex", gap: "6px", alignItems: "center" }}>
                        <AlertCircle size={14} /> {error}
                    </p>
                )}
                {loadedAt && (
                    <p style={{ marginTop: "16px", fontSize: "11px", color: "rgba(83,55,43,0.4)" }}>
                        Data as of {new Date(loadedAt).toLocaleTimeString()}. Press Refresh to see newer approvals.
                    </p>
                )}
            </div>

            {batch && (
                <div style={{ ...card, padding: "16px", overflowX: "auto" }}>
                    {rows.length === 0 ? (
                        <p style={{ padding: "24px", textAlign: "center", fontSize: "13px", color: "rgba(83,55,43,0.5)" }}>No members in this batch.</p>
                    ) : (
                        <table style={{ width: "100%", borderCollapse: "collapse", minWidth: "860px" }}>
                            <thead>
                                <tr>
                                    <th style={th}>Rank</th>
                                    <th style={th}>Client</th>
                                    <th style={{ ...th, textAlign: "right" }}>Points</th>
                                    {timeframe === "overall" && <th style={th}>Top-3 days</th>}
                                    <th style={th}>Made up of</th>
                                    <th style={th}>Upload times (avg / last / first)</th>
                                    <th style={th}>Why this rank</th>
                                </tr>
                            </thead>
                            <tbody>
                                {rows.map((r, i) => {
                                    const isOpen = open === r.id;
                                    return (
                                        <Fragment key={r.id}>
                                            <tr onClick={() => setOpen(isOpen ? null : r.id)} style={{ cursor: "pointer", opacity: r.deactivated ? 0.6 : 1 }}>
                                                <td style={{ ...td, fontWeight: 900, whiteSpace: "nowrap" }}>
                                                    {isOpen ? <ChevronDown size={12} style={{ display: "inline", marginRight: "4px" }} /> : <ChevronRight size={12} style={{ display: "inline", marginRight: "4px" }} />}
                                                    #{r.rank}
                                                </td>
                                                <td style={td}>
                                                    <div style={{ fontWeight: 800 }}>
                                                        {r.name}
                                                        {r.deactivated && (
                                                            <span style={{ marginLeft: "8px", padding: "2px 8px", borderRadius: "9999px", background: "rgba(220,38,38,0.08)", color: "#dc2626", fontSize: "9px", fontWeight: 900, textTransform: "uppercase", letterSpacing: "0.05em" }}>
                                                                Deactivated
                                                            </span>
                                                        )}
                                                    </div>
                                                    <div style={{ fontSize: "11px", color: "rgba(83,55,43,0.5)" }}>{r.team}</div>
                                                </td>
                                                <td style={{ ...td, textAlign: "right", fontWeight: 900, fontSize: "15px" }}>{r.points}</td>
                                                {timeframe === "overall" && (
                                                    <td style={{ ...td, fontSize: "11px", color: "rgba(83,55,43,0.7)" }}>
                                                        <div style={{ fontWeight: 900, fontSize: "14px", color: "#53372b" }}>{r.topDays ?? 0}</div>
                                                        {r.topDayList.map(t => `D${t.day} #${t.rank}`).join(", ")}
                                                    </td>
                                                )}
                                                <td style={{ ...td, fontSize: "11px", color: "rgba(83,55,43,0.7)", whiteSpace: "nowrap" }}>
                                                    Tasks {r.taskPoints} ({r.taskCount})<br />
                                                    Cards {r.cardPoints} ({r.cardCount})<br />
                                                    Awards {r.awardPoints} ({r.awardCount})
                                                </td>
                                                <td style={{ ...td, whiteSpace: "nowrap", fontSize: "12px", lineHeight: 1.6 }}>
                                                    <strong title="The middle point of all this member's upload times. Earlier is better.">Avg {formatTime(r.avgAt)}</strong><br />
                                                    <span style={{ color: "rgba(83,55,43,0.6)" }}>Last {formatTime(r.lastAt)}<br />First {formatTime(r.firstAt)}</span>
                                                </td>
                                                <td style={{ ...td, fontSize: "12px", lineHeight: 1.5, maxWidth: "340px" }}>{explainRank(rows, i)}</td>
                                            </tr>
                                            {isOpen && (
                                                <tr>
                                                    <td colSpan={timeframe === "overall" ? 7 : 6} style={{ padding: "0 12px 16px 40px" }}>
                                                        {r.entries.length === 0 ? (
                                                            <p style={{ fontSize: "12px", color: "rgba(83,55,43,0.5)", margin: 0 }}>No points counted in this timeframe.</p>
                                                        ) : (
                                                            <table style={{ width: "100%", borderCollapse: "collapse", background: "#fcfaf5", borderRadius: "16px" }}>
                                                                <thead>
                                                                    <tr>
                                                                        <th style={th}>Time (upload / granted)</th>
                                                                        <th style={th}>Type</th>
                                                                        <th style={th}>Item</th>
                                                                        <th style={th}>Day</th>
                                                                        <th style={{ ...th, textAlign: "right" }}>Points</th>
                                                                    </tr>
                                                                </thead>
                                                                <tbody>
                                                                    {r.entries.map((e, k) => (
                                                                        <tr key={k}>
                                                                            <td style={{ ...td, fontSize: "12px", whiteSpace: "nowrap" }}>{formatTime(e.at)}</td>
                                                                            <td style={{ ...td, fontSize: "12px" }}>{e.kind}</td>
                                                                            <td style={{ ...td, fontSize: "12px" }}>{e.title}</td>
                                                                            <td style={{ ...td, fontSize: "12px" }}>{e.day}</td>
                                                                            <td style={{ ...td, fontSize: "12px", textAlign: "right", fontWeight: 800 }}>{e.points > 0 ? `+${e.points}` : e.points}</td>
                                                                        </tr>
                                                                    ))}
                                                                </tbody>
                                                            </table>
                                                        )}
                                                    </td>
                                                </tr>
                                            )}
                                        </Fragment>
                                    );
                                })}
                            </tbody>
                        </table>
                    )}
                </div>
            )}
        </div>
    );
}
