"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Loader2, Plus } from "lucide-react";
import type { LeadEmployee } from "@/lib/leads";

const input = "w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm min-h-[44px] sm:min-h-0";
const empty = { name: "", email: "", phone: "", hrmsId: "", branch: "Delhi" };

// Admin: who receives new website leads automatically. Switch someone off while they are away.
export function LeadEmployeesPanel() {
  const [rows, setRows] = useState<LeadEmployee[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [form, setForm] = useState(empty);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [sort, setSort] = useState<"name" | "branch" | "status">("name");

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/lead-employees", { cache: "no-store" });
      const data = await res.json();
      if (!data.success) throw new Error(data.error || "Could not load employees");
      setRows(data.employees);
      setError("");
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const save = async (body: object, key: string) => {
    setBusy(key);
    setError("");
    try {
      const res = await fetch("/api/lead-employees", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = await res.json();
      if (!data.success) throw new Error(data.error || "Could not save");
      await load();
      return true;
    } catch (e: any) {
      setError(e.message);
      return false;
    } finally {
      setBusy(null);
    }
  };

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    const key = editingId || "new";
    if (await save(form, key)) {
      setForm(empty);
      setEditingId(null);
    }
  };

  const edit = (r: LeadEmployee) => {
    setEditingId(r.id);
    setForm({ name: r.name, email: r.email, phone: r.phone, hrmsId: r.hrmsId || "", branch: r.branch });
  };

  const cancelEdit = () => {
    setEditingId(null);
    setForm(empty);
  };

  const activeCount = rows.filter((r) => r.active).length;

  const sortedRows = [...rows].sort((a, b) => {
    if (sort === "branch") return a.branch.localeCompare(b.branch) || a.name.localeCompare(b.name);
    if (sort === "status") return Number(b.active) - Number(a.active) || a.name.localeCompare(b.name);
    return a.name.localeCompare(b.name);
  });

  return (
    <section className="space-y-4">
      <div>
        <h2 className="text-lg font-bold text-[#2E2E2E]">Lead team</h2>
        <p className="text-sm text-slate-600">
          New website leads go automatically to the active person with the fewest open customers, and the customer gets a WhatsApp with that
          person&apos;s name and number. {activeCount} active.
        </p>
      </div>

      {error && <p className="text-sm text-red-600" role="alert">{error}</p>}

      <div className="flex items-center justify-end gap-2">
        <label className="text-xs font-semibold text-slate-600" htmlFor="lead-team-sort">Sort by</label>
        <select
          id="lead-team-sort"
          className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm"
          value={sort}
          onChange={(e) => setSort(e.target.value as typeof sort)}
        >
          <option value="name">Name</option>
          <option value="branch">Branch</option>
          <option value="status">Active first</option>
        </select>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto">
        <table className="w-full min-w-[720px] text-left text-sm">
          <thead className="text-xs uppercase tracking-wide text-slate-500 border-b border-slate-200">
            <tr>
              <th className="px-4 py-3">Name</th>
              <th className="px-4 py-3">Email (sign-in)</th>
              <th className="px-4 py-3">Phone</th>
              <th className="px-4 py-3">HRMS ID</th>
              <th className="px-4 py-3">Branch</th>
              <th className="px-4 py-3">Takes new leads</th>
              <th className="px-4 py-3"></th>
            </tr>
          </thead>
          <tbody>
            {loading && (
              <tr><td colSpan={7} className="px-4 py-6 text-center text-slate-500"><Loader2 className="w-5 h-5 animate-spin inline text-[#FF5A00]" /></td></tr>
            )}
            {!loading && rows.length === 0 && (
              <tr><td colSpan={7} className="px-4 py-6 text-center text-slate-500">No employees yet. Add one below, or run the seed script.</td></tr>
            )}
            {sortedRows.map((r) => (
              <tr key={r.id} className={`border-b border-slate-100 last:border-0 ${editingId === r.id ? "bg-amber-50" : ""}`}>
                <td className="px-4 py-3 font-semibold">{r.name}</td>
                <td className="px-4 py-3">{r.email}</td>
                <td className="px-4 py-3">{r.phone}</td>
                <td className="px-4 py-3">{r.hrmsId || "—"}</td>
                <td className="px-4 py-3">{r.branch}</td>
                <td className="px-4 py-3">
                  <button
                    role="switch"
                    aria-checked={r.active}
                    aria-label={`${r.name} takes new leads`}
                    disabled={busy === r.id}
                    onClick={() => save({ name: r.name, email: r.email, phone: r.phone, hrmsId: r.hrmsId || undefined, branch: r.branch, active: !r.active }, r.id)}
                    className={`min-h-[44px] sm:min-h-0 px-3 py-1 rounded-full text-xs font-bold cursor-pointer disabled:opacity-60 ${r.active ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-600"}`}
                  >
                    {r.active ? "Active" : "Off"}
                  </button>
                </td>
                <td className="px-4 py-3">
                  <button
                    type="button"
                    onClick={() => edit(r)}
                    className="min-h-[44px] sm:min-h-0 px-3 py-1 rounded-full text-xs font-bold cursor-pointer bg-slate-100 text-slate-700 hover:bg-slate-200"
                  >
                    Edit
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <form onSubmit={add} className="bg-white rounded-xl border border-slate-200 p-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-6 items-end">
        {editingId && (
          <p className="sm:col-span-2 lg:col-span-6 text-xs font-semibold text-amber-700">
            Editing {rows.find((r) => r.id === editingId)?.name} —{" "}
            <button type="button" onClick={cancelEdit} className="underline cursor-pointer">cancel</button>
          </p>
        )}
        <label className="text-xs font-semibold text-slate-600">Name<input className={input} required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
        <label className="text-xs font-semibold text-slate-600">
          Email
          <input
            className={`${input} ${editingId ? "bg-slate-100 text-slate-500 cursor-not-allowed" : ""}`}
            required
            type="email"
            readOnly={!!editingId}
            title={editingId ? "Email can't be changed here — it's the saved record's key. Remove and re-add to change it." : undefined}
            value={form.email}
            onChange={(e) => !editingId && setForm({ ...form, email: e.target.value })}
          />
        </label>
        <label className="text-xs font-semibold text-slate-600">Phone (10 digits)<input className={input} required inputMode="numeric" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></label>
        <label className="text-xs font-semibold text-slate-600">HRMS ID<input className={input} value={form.hrmsId} onChange={(e) => setForm({ ...form, hrmsId: e.target.value })} /></label>
        <label className="text-xs font-semibold text-slate-600">Branch
          <select className={input} value={form.branch} onChange={(e) => setForm({ ...form, branch: e.target.value })}>
            <option>Delhi</option><option>Dehradun</option><option>Rudrapur</option>
          </select>
        </label>
        <button disabled={busy === (editingId || "new")} className="min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#2E2E2E] text-white text-sm font-bold px-4 cursor-pointer disabled:opacity-60">
          {busy === (editingId || "new") ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />} {editingId ? "Save changes" : "Add / update"}
        </button>
      </form>
    </section>
  );
}
