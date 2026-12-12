"use client";

import { useState, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Layers, Plus, Lock, Unlock, Calendar, LayoutDashboard, Search, RefreshCw, X, User, Power, PowerOff, Zap } from "lucide-react";
import { getAllEntities, upsertEntity } from "@/lib/azureDb";
import { DEFAULT_TOTAL_DAYS, DURATION_PRESETS, MAX_TOTAL_DAYS, GRACE_DAYS, getBatchTotalDays } from "@/lib/batchDays";
import Link from "next/link";

// Preset buttons (10 / 21) plus a custom number field for the challenge length.
const DurationPicker = ({ value, onChange }: { value: number; onChange: (n: number) => void }) => (
    <div>
        <label style={{ display: 'block', fontSize: '10px', fontWeight: 'bold', color: '#9f4022', textTransform: 'uppercase', marginBottom: '8px' }}>Challenge Length</label>
        <div style={{ display: 'flex', gap: '8px' }}>
            {DURATION_PRESETS.map(n => (
                <button
                    key={n}
                    type="button"
                    onClick={() => onChange(n)}
                    style={{ flex: 1, padding: '12px', borderRadius: '12px', border: value === n ? 'none' : '1px solid #eee', background: value === n ? '#9f4022' : 'white', color: value === n ? 'white' : '#53372b', fontWeight: 'bold', fontSize: '12px', cursor: 'pointer' }}
                >
                    {n} Days
                </button>
            ))}
            <input
                type="number"
                min={1}
                max={MAX_TOTAL_DAYS}
                value={value}
                onChange={(e) => {
                    const n = parseInt(e.target.value);
                    if (!isNaN(n)) onChange(Math.max(1, Math.min(MAX_TOTAL_DAYS, n)));
                }}
                title="Custom number of days"
                style={{ width: '80px', padding: '12px', borderRadius: '12px', border: '1px solid #eee', outline: 'none', textAlign: 'center' }}
            />
        </div>
    </div>
);

export default function BatchesPage() {
    const [batches, setBatches] = useState<any[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [isCreating, setIsCreating] = useState(false);
    const [newBatch, setNewBatch] = useState({ name: '', start_date: new Date().toISOString().split('T')[0], total_days: DEFAULT_TOTAL_DAYS });
    const [editingBatch, setEditingBatch] = useState<any>(null);
    const [editStartDate, setEditStartDate] = useState('');
    const [editTotalDays, setEditTotalDays] = useState(DEFAULT_TOTAL_DAYS);
    const [isSavingDate, setIsSavingDate] = useState(false);

    // Mirrors the client's day calculation (Client dashboard/src/App.jsx):
    // whole days between midnight-of-start and midnight-of-today, +1, clamped 1..(length + 7).
    const dayFromStartDate = (dateStr: string, totalDays: number = DEFAULT_TOTAL_DAYS) => {
        if (!dateStr) return 1;
        const start = new Date(dateStr);
        if (isNaN(start.getTime())) return 1;
        const now = new Date();
        const startOnly = new Date(start.getFullYear(), start.getMonth(), start.getDate());
        const nowOnly = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        const diff = nowOnly.getTime() - startOnly.getTime();
        return Math.max(1, Math.min(totalDays + GRACE_DAYS, Math.floor(diff / (1000 * 60 * 60 * 24)) + 1));
    };

    const fetchBatches = async () => {
        setIsLoading(true);
        try {
            const data = await getAllEntities("Flashcards");
            // Handle both camelCase and PascalCase from Azure
            const filtered = data.filter((e: any) => 
                (e.partitionKey === "CONFIG_BATCH" || e.PartitionKey === "CONFIG_BATCH")
            );
            setBatches(filtered || []);
        } catch (err) {
            console.error(err);
        }
        setIsLoading(false);
    };

    useEffect(() => {
        fetchBatches();
    }, []);

    const handleCreateBatch = async () => {
        if (!newBatch.name) return;
        const id = newBatch.name.replace(/\s+/g, '_').toUpperCase();
        const batch = {
            partitionKey: "CONFIG_BATCH",
            rowKey: id,
            name: newBatch.name,
            start_date: new Date(newBatch.start_date).toISOString(),
            total_days: newBatch.total_days,
            is_locked: false,
            is_active: true,
            type: 'batch_config',
            created_at: new Date().toISOString()
        };

        try {
            await upsertEntity("Flashcards", batch);
            setIsCreating(false);
            setNewBatch({ name: '', start_date: new Date().toISOString().split('T')[0], total_days: DEFAULT_TOTAL_DAYS });
            fetchBatches();
        } catch (err) {
            alert("Failed to create batch: " + err);
        }
    };

    const toggleLock = async (batch: any) => {
        const rKey = batch.rowKey || batch.RowKey;
        await upsertEntity("Flashcards", {
            ...batch,
            partitionKey: "CONFIG_BATCH",
            rowKey: rKey,
            is_locked: !batch.is_locked
        });
        fetchBatches();
    };

    /**
     * Disable signs every member of the batch out (same `force_logout_at` stamp as
     * Members → Sign out). Their batch_id is kept, so the batch's rankings and history
     * stay; on their next sign-in the client shows the waiting screen until they are
     * moved to another batch (Batch Assign or Members → Transfer). Enable undoes it:
     * members go straight back to this batch's dashboard.
     */
    const toggleActive = async (batch: any) => {
        const rKey = batch.rowKey || batch.RowKey;
        const disabling = batch.is_active !== false;
        let members: any[] = [];
        if (disabling) {
            try {
                const profiles = (await getAllEntities("Profiles")) as any[];
                members = (profiles || []).filter((p: any) => p.batch_id === rKey);
            } catch {
                alert("Could not load this batch's members. Nothing was changed.");
                return;
            }
            const ok = confirm(
                `Disable "${batch.name || rKey}"?\n\n` +
                `All ${members.length} member(s) will be signed out within a few seconds. ` +
                `When they sign in again they will see the waiting screen until you assign them another batch.\n\n` +
                `Their points, rankings and history in this batch are kept. You can Activate the batch again later.`
            );
            if (!ok) return;
        }
        await upsertEntity("Flashcards", {
            ...batch,
            partitionKey: "CONFIG_BATCH",
            rowKey: rKey,
            is_active: !disabling
        });
        if (disabling && members.length) {
            const stamp = new Date().toISOString();
            const results = await Promise.allSettled(members.map((p: any) =>
                upsertEntity("Profiles", { partitionKey: "Profile", rowKey: p.rowKey || p.RowKey, force_logout_at: stamp })
            ));
            const failed = results.filter(r => r.status === "rejected").length;
            alert(failed
                ? `Batch disabled. ${members.length - failed} member(s) will be signed out; ${failed} could not be signed out (they will still see the waiting screen next time they open the app).`
                : `Batch disabled. ${members.length} member(s) will be signed out within a few seconds.`);
        }
        fetchBatches();
    };

    const openEditDate = (batch: any) => {
        const raw = batch.start_date || batch.StartDate || batch.startDate;
        const d = raw ? new Date(raw) : new Date();
        setEditStartDate(isNaN(d.getTime()) ? new Date().toISOString().split('T')[0] : d.toISOString().split('T')[0]);
        setEditTotalDays(getBatchTotalDays(batch));
        setEditingBatch(batch);
    };

    const saveStartDate = async () => {
        if (!editingBatch || !editStartDate) return;
        const rKey = editingBatch.rowKey || editingBatch.RowKey;
        const newDay = dayFromStartDate(editStartDate, editTotalDays);
        const oldTotal = getBatchTotalDays(editingBatch);
        const confirmMove = window.confirm(
            `Set ${editingBatch.name}'s start date to ${new Date(editStartDate).toLocaleDateString()}` +
            (editTotalDays !== oldTotal ? ` and change the challenge from ${oldTotal} to ${editTotalDays} days` : '') + `?\n\n` +
            `Members will move to Day ${newDay} of ${editTotalDays}. Task release times recalculate from the new date. ` +
            `Approved submissions are kept.`
        );
        if (!confirmMove) return;

        setIsSavingDate(true);
        try {
            await upsertEntity("Flashcards", {
                ...editingBatch,
                partitionKey: "CONFIG_BATCH",
                rowKey: rKey,
                start_date: new Date(editStartDate).toISOString(),
                total_days: editTotalDays
            });
            setEditingBatch(null);
            fetchBatches();
        } catch (err) {
            alert("Failed to update batch schedule: " + err);
        }
        setIsSavingDate(false);
    };

    const startChallenge = async (batch: any) => {
        const rKey = batch.rowKey || batch.RowKey;
        const confirmStart = window.confirm(`Initialization Sequence: Do you want to START the ${getBatchTotalDays(batch)}-day challenge for ${batch.name} from TODAY?`);
        if (!confirmStart) return;

        await upsertEntity("Flashcards", {
            ...batch,
            partitionKey: "CONFIG_BATCH",
            rowKey: rKey,
            is_started: true,
            start_date: new Date().toISOString()
        });
        fetchBatches();
    };

    return (
        <div style={{ minHeight: '100vh', background: '#fcfaf5', padding: '40px' }}>
            <div style={{ maxWidth: '1000px', margin: '0 auto' }}>
                {/* Header */}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '40px' }}>
                    <div>
                        <Link href="/" style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#999', fontSize: '11px', fontWeight: 'bold', textDecoration: 'none', marginBottom: '16px' }}>
                            <LayoutDashboard size={14} />
                            BACK TO DASHBOARD
                        </Link>
                        <h1 style={{ fontFamily: "'Bodoni Moda', serif", fontSize: '32px', color: '#53372b', margin: 0 }}>Batch Operations</h1>
                        <p style={{ color: '#999', fontSize: '14px', marginTop: '4px' }}>Deploy and manage concurrent challenge cycles.</p>
                    </div>
                    <button 
                        onClick={() => setIsCreating(true)}
                        style={{ padding: '14px 24px', background: '#9f4022', color: 'white', border: 'none', borderRadius: '14px', fontWeight: 'bold', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '10px' }}
                    >
                        <Plus size={18} />
                        Launch New Batch
                    </button>
                </div>

                {/* Batch Grid */}
                {isLoading ? (
                    <div style={{ display: 'flex', justifyContent: 'center', padding: '100px' }}>
                        <RefreshCw className="animate-spin" size={40} color="#9f4022" />
                    </div>
                ) : (
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: '24px' }}>
                        {batches.map(batch => {
                            const rKey = batch.rowKey || batch.RowKey;
                            return (
                                <motion.div 
                                    key={rKey}
                                    whileHover={{ y: -5 }}
                                    style={{ background: 'white', borderRadius: '24px', padding: '32px', border: '1px solid #eee', boxShadow: '0 10px 30px rgba(0,0,0,0.02)' }}
                                >
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '24px' }}>
                                        <div style={{ width: '48px', height: '48px', background: '#fcfaf5', borderRadius: '14px', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#9f4022' }}>
                                            <Layers size={24} />
                                        </div>
                                        <div style={{ display: 'flex', gap: '8px' }}>
                                            <div style={{ 
                                                padding: '6px 12px', 
                                                borderRadius: '20px', 
                                                fontSize: '10px', 
                                                fontWeight: 'bold', 
                                                background: batch.is_active === false ? 'rgba(0, 0, 0, 0.1)' : 'rgba(111, 142, 124, 0.1)',
                                                color: batch.is_active === false ? '#666' : '#6f8e7c',
                                                textTransform: 'uppercase',
                                                letterSpacing: '0.05em'
                                            }}>
                                                {batch.is_active === false ? 'Inactive' : 'Live'}
                                            </div>
                                            <div style={{ 
                                                padding: '6px 12px', 
                                                borderRadius: '20px', 
                                                fontSize: '10px', 
                                                fontWeight: 'bold', 
                                                background: batch.is_locked ? 'rgba(239, 68, 68, 0.1)' : 'rgba(34, 197, 94, 0.1)',
                                                color: batch.is_locked ? '#dc2626' : '#16a34a',
                                                textTransform: 'uppercase',
                                                letterSpacing: '0.05em'
                                            }}>
                                                {batch.is_locked ? 'Locked' : 'Active'}
                                            </div>
                                        </div>
                                    </div>
                                    
                                    <Link href={`/batches/${rKey}`} style={{ textDecoration: 'none' }}>
                                        <h3 style={{ margin: '0 0 8px 0', fontSize: '20px', color: '#53372b', fontWeight: 'bold', cursor: 'pointer' }}>{batch.name}</h3>
                                    </Link>
                                    <p style={{ margin: '0 0 24px 0', fontSize: '11px', color: '#999', fontWeight: 'bold' }}>ID: {rKey}</p>
                                    
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '32px' }}>
                                        <Calendar size={16} color="#999" />
                                        <span style={{ fontSize: '14px', color: '#53372b', fontWeight: '500' }}>Starts: {new Date(batch.start_date).toLocaleDateString()} &middot; {getBatchTotalDays(batch)} Days</span>
                                        <button
                                            onClick={() => openEditDate(batch)}
                                            style={{
                                                marginLeft: 'auto',
                                                padding: '4px 10px',
                                                borderRadius: '8px',
                                                border: '1px solid #eee',
                                                background: 'white',
                                                color: '#9f4022',
                                                fontSize: '10px',
                                                fontWeight: 'bold',
                                                textTransform: 'uppercase',
                                                letterSpacing: '0.05em',
                                                cursor: 'pointer'
                                            }}
                                        >
                                            Edit
                                        </button>
                                    </div>

                                    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                                        <div style={{ display: 'flex', gap: '12px' }}>
                                            <Link href={batch.is_active === false ? '#' : `/batches/${rKey}`} style={{ flex: 1, textDecoration: 'none' }}>
                                                <button 
                                                    disabled={batch.is_active === false}
                                                    style={{ 
                                                        width: '100%', 
                                                        padding: '12px', 
                                                        borderRadius: '12px', 
                                                        border: '1px solid #9f4022', 
                                                        background: 'rgba(159, 64, 34, 0.05)', 
                                                        color: '#9f4022', 
                                                        fontWeight: 'bold', 
                                                        fontSize: '12px', 
                                                        cursor: batch.is_active === false ? 'not-allowed' : 'pointer',
                                                        opacity: batch.is_active === false ? 0.4 : 1,
                                                        display: 'flex',
                                                        alignItems: 'center',
                                                        justifyContent: 'center',
                                                        gap: '8px'
                                                    }}
                                                >
                                                    <User size={14} />
                                                    Members
                                                </button>
                                            </Link>
                                            <Link href={batch.is_active === false ? '#' : `/batches/${rKey}`} style={{ flex: 1, textDecoration: 'none' }}>
                                                <button 
                                                    disabled={batch.is_active === false}
                                                    style={{ 
                                                        width: '100%', 
                                                        padding: '12px', 
                                                        borderRadius: '12px', 
                                                        border: '1px solid #eee', 
                                                        background: 'white', 
                                                        color: '#53372b', 
                                                        fontWeight: 'bold', 
                                                        fontSize: '12px', 
                                                        cursor: batch.is_active === false ? 'not-allowed' : 'pointer',
                                                        opacity: batch.is_active === false ? 0.4 : 1,
                                                        display: 'flex',
                                                        alignItems: 'center',
                                                        justifyContent: 'center',
                                                        gap: '8px'
                                                    }}
                                                >
                                                    <LayoutDashboard size={14} />
                                                    Tasks
                                                </button>
                                            </Link>
                                        </div>
                                        <div style={{ display: 'flex', gap: '8px' }}>
                                            <button 
                                                onClick={() => toggleLock(batch)}
                                                style={{ 
                                                    flex: 1,
                                                    padding: '12px', 
                                                    borderRadius: '12px', 
                                                    border: '1px solid #eee', 
                                                    background: 'white', 
                                                    color: '#53372b', 
                                                    fontWeight: 'bold', 
                                                    fontSize: '10px', 
                                                    cursor: 'pointer',
                                                    display: 'flex',
                                                    alignItems: 'center',
                                                    justifyContent: 'center',
                                                    gap: '8px'
                                                }}
                                            >
                                                {batch.is_locked ? <Unlock size={12} /> : <Lock size={12} />}
                                                {batch.is_locked ? 'Unlock' : 'Lock'}
                                            </button>
                                            <button 
                                                onClick={() => toggleActive(batch)}
                                                style={{ 
                                                    flex: 1,
                                                    padding: '12px', 
                                                    borderRadius: '12px', 
                                                    border: '1px solid #eee', 
                                                    background: batch.is_active === false ? 'rgba(34, 197, 94, 0.05)' : 'rgba(239, 68, 68, 0.05)', 
                                                    color: batch.is_active === false ? '#16a34a' : '#dc2626', 
                                                    fontWeight: 'bold', 
                                                    fontSize: '10px', 
                                                    cursor: 'pointer',
                                                    display: 'flex',
                                                    alignItems: 'center',
                                                    justifyContent: 'center',
                                                    gap: '8px'
                                                }}
                                            >
                                                {batch.is_active === false ? <Power size={12} /> : <PowerOff size={12} />}
                                                {batch.is_active === false ? 'Activate' : 'Disable'}
                                            </button>
                                        </div>
                                        
                                        {!batch.is_started && batch.is_active !== false && (
                                            <button 
                                                onClick={() => startChallenge(batch)}
                                                style={{ 
                                                    width: '100%',
                                                    padding: '14px', 
                                                    borderRadius: '12px', 
                                                    border: 'none', 
                                                    background: 'linear-gradient(135deg, #16a34a 0%, #15803d 100%)', 
                                                    color: 'white', 
                                                    fontWeight: '900', 
                                                    fontSize: '11px', 
                                                    textTransform: 'uppercase',
                                                    letterSpacing: '0.1em',
                                                    cursor: 'pointer',
                                                    display: 'flex',
                                                    alignItems: 'center',
                                                    justifyContent: 'center',
                                                    gap: '8px',
                                                    boxShadow: '0 10px 20px rgba(22, 163, 74, 0.2)'
                                                }}
                                            >
                                                <Zap size={14} fill="currentColor" />
                                                Initiate {getBatchTotalDays(batch)}-Day Protocol
                                            </button>
                                        )}
                                        
                                        {batch.is_started && (
                                            <div style={{ 
                                                textAlign: 'center', 
                                                padding: '10px', 
                                                background: 'rgba(83, 55, 43, 0.05)', 
                                                borderRadius: '10px', 
                                                fontSize: '10px', 
                                                fontWeight: 'bold', 
                                                color: 'var(--accent)',
                                                textTransform: 'uppercase',
                                                letterSpacing: '0.1em'
                                            }}>
                                                Protocol in Progress 📡
                                            </div>
                                        )}
                                    </div>
                                </motion.div>
                            );
                        })}
                    </div>
                )}

                {/* Create Modal */}
                <AnimatePresence>
                    {isCreating && (
                        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px' }}>
                            <motion.div initial={{ scale: 0.9, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} style={{ width: '400px', background: 'white', borderRadius: '24px', padding: '40px' }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '32px' }}>
                                    <h3 style={{ margin: 0, fontSize: '20px', color: '#53372b' }}>Launch New Batch</h3>
                                    <button onClick={() => setIsCreating(false)} style={{ border: 'none', background: 'transparent', cursor: 'pointer' }}><X size={24} /></button>
                                </div>

                                <div style={{ marginBottom: '20px' }}>
                                    <label style={{ display: 'block', fontSize: '10px', fontWeight: 'bold', color: '#9f4022', textTransform: 'uppercase', marginBottom: '8px' }}>Batch Name</label>
                                    <input 
                                        type="text" 
                                        placeholder="e.g. May 2024 Challenge" 
                                        value={newBatch.name}
                                        onChange={(e) => setNewBatch({...newBatch, name: e.target.value})}
                                        style={{ width: '100%', padding: '14px', borderRadius: '12px', border: '1px solid #eee', outline: 'none' }} 
                                    />
                                </div>

                                <div style={{ marginBottom: '20px' }}>
                                    <label style={{ display: 'block', fontSize: '10px', fontWeight: 'bold', color: '#9f4022', textTransform: 'uppercase', marginBottom: '8px' }}>Start Date</label>
                                    <input 
                                        type="date" 
                                        value={newBatch.start_date}
                                        onChange={(e) => setNewBatch({...newBatch, start_date: e.target.value})}
                                        style={{ width: '100%', padding: '14px', borderRadius: '12px', border: '1px solid #eee', outline: 'none' }} 
                                    />
                                </div>

                                <div style={{ marginBottom: '32px' }}>
                                    <DurationPicker value={newBatch.total_days} onChange={(n) => setNewBatch({ ...newBatch, total_days: n })} />
                                </div>

                                <button 
                                    onClick={handleCreateBatch}
                                    style={{ width: '100%', padding: '16px', background: '#9f4022', color: 'white', border: 'none', borderRadius: '12px', fontWeight: 'bold', cursor: 'pointer' }}
                                >
                                    Deploy Protocol
                                </button>
                            </motion.div>
                        </div>
                    )}
                </AnimatePresence>

                {/* Edit Start Date Modal */}
                <AnimatePresence>
                    {editingBatch && (
                        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px' }}>
                            <motion.div initial={{ scale: 0.9, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} style={{ width: '400px', background: 'white', borderRadius: '24px', padding: '40px' }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '32px' }}>
                                    <h3 style={{ margin: 0, fontSize: '20px', color: '#53372b' }}>Edit Schedule</h3>
                                    <button onClick={() => setEditingBatch(null)} style={{ border: 'none', background: 'transparent', cursor: 'pointer' }}><X size={24} /></button>
                                </div>

                                <p style={{ margin: '0 0 20px 0', fontSize: '12px', color: '#999' }}>
                                    {editingBatch.name} &middot; ID: {editingBatch.rowKey || editingBatch.RowKey}
                                </p>

                                <div style={{ marginBottom: '20px' }}>
                                    <label style={{ display: 'block', fontSize: '10px', fontWeight: 'bold', color: '#9f4022', textTransform: 'uppercase', marginBottom: '8px' }}>Start Date</label>
                                    <input
                                        type="date"
                                        value={editStartDate}
                                        onChange={(e) => setEditStartDate(e.target.value)}
                                        style={{ width: '100%', padding: '14px', borderRadius: '12px', border: '1px solid #eee', outline: 'none' }}
                                    />
                                </div>

                                <div style={{ marginBottom: '20px' }}>
                                    <DurationPicker value={editTotalDays} onChange={setEditTotalDays} />
                                </div>

                                <div style={{ marginBottom: '32px', padding: '14px', background: '#fcfaf5', borderRadius: '12px', fontSize: '12px', color: '#53372b' }}>
                                    Members will move to <strong>Day {dayFromStartDate(editStartDate, editTotalDays)}</strong> of {editTotalDays}.
                                    {dayFromStartDate(editStartDate, editTotalDays) === 1 && ' The challenge restarts from the beginning.'}
                                </div>

                                <button
                                    onClick={saveStartDate}
                                    disabled={isSavingDate || !editStartDate}
                                    style={{ width: '100%', padding: '16px', background: '#9f4022', color: 'white', border: 'none', borderRadius: '12px', fontWeight: 'bold', cursor: isSavingDate ? 'not-allowed' : 'pointer', opacity: isSavingDate ? 0.6 : 1 }}
                                >
                                    {isSavingDate ? 'Saving...' : 'Save Schedule'}
                                </button>
                            </motion.div>
                        </div>
                    )}
                </AnimatePresence>
            </div>
        </div>
    );
}
