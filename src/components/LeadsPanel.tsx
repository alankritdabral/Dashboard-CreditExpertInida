"use client";

import { createPortal } from "react-dom";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, BellRing, Download, FileText, Flame, Landmark, Loader2, Phone, RefreshCw, Search, Trash2, Users, X } from "lucide-react";
import type { Lead, LeadStatus } from "@/lib/leads";
import { QUALIFICATION_REASONS, QUALIFICATION_REASON_LABEL, junkReasons } from "@/lib/leadQualification";
import { leadKinds, LEAD_KIND_LABEL, type LeadKind } from "@/lib/leadKinds";
import { downloadLeadsExcel } from "@/lib/leadExport";
import { isStale, leadScore } from "@/lib/leadScore";
import { CreditReportDashboard } from "@/components/CreditReportDashboard";
import { LeadDetailModal } from "@/components/LeadDetailModal";
import type { LoginSheetMatch } from "@/lib/loginSheetLookup";

const STATUS_LABEL: Record<LeadStatus, string> = {
  NEW: "New",
  CONTACTED: "Contacted",
  FOLLOW_UP: "Follow up",
  CONVERTED: "Converted",
  NOT_INTERESTED: "Not interested",
  NOT_ELIGIBLE: "Not eligible",
  BUSY: "Busy",
  RINGING: "Ringing",
  JUNK: "Junk",
};
const POLL_MS = 8000;
const STATUSES = Object.keys(STATUS_LABEL) as LeadStatus[];

// Only the active auto-assign team can be given leads: they have the phone number the WhatsApp needs.
interface Employee {
  name: string;
  email: string;
  phone?: string;
  active?: boolean;
}

const KIND_STYLE: Record<LeadKind, string> = {
  eligibility: "bg-violet-50 text-violet-700 border-violet-200",
  details: "bg-brand-50 text-brand-700 border-brand-200",
  other: "bg-slate-100 text-slate-600 border-slate-200",
};
type KindTab = "all" | LeadKind;

const fmtDate = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "—";
const rupees = (n: number | null) => (n == null ? "—" : `₹${n.toLocaleString("en-IN")}`);
// Matches the login-sheet lookup's own normalization server-side, so a lead's phone always
// finds its entry regardless of how it was typed (+91, spaces, etc.).
const phoneKey = (phone: string) => phone.replace(/\D/g, "").slice(-10);

const SEEN_KEY = "leads:lastSeenAssignedAt";

// Admin: all leads + assign each to one employee. Employee: own leads only.
export function LeadsPanel({ isAdmin, onNewLeadsCount }: { isAdmin: boolean; onNewLeadsCount?: (n: number) => void }) {
  const [leads, setLeads] = useState<Lead[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [filter, setFilter] = useState<"all" | "unassigned" | string>("all");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<"hot" | "newest" | "oldest" | "salary" | "noRemarks">("newest");
  const [statusF, setStatusF] = useState<"all" | LeadStatus>("all");
  // junk-only: which "why it's junk" reasons are picked, and whether to show those or everything except them
  const [selectedReasons, setSelectedReasons] = useState<Set<string>>(new Set());
  const [reasonInvert, setReasonInvert] = useState(false);
  const [reasonMenuOpen, setReasonMenuOpen] = useState(false);
  const reasonMenuRef = useRef<HTMLDivElement>(null);
  // junk-only: show only leads whose CIBIL score is at/above this, editable (default 600)
  const [minScoreOn, setMinScoreOn] = useState(false);
  const [minScore, setMinScore] = useState(600);
  const [tierF, setTierF] = useState<"all" | "hot">("all");
  const [kindTab, setKindTab] = useState<KindTab>("all");
  const [reportOnly, setReportOnly] = useState(false);
  const [loginSheet, setLoginSheet] = useState<Record<string, LoginSheetMatch>>({});
  const [loginSheetOnly, setLoginSheetOnly] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<{ ids: string[]; label: string } | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [range, setRange] = useState<"all" | "today" | "yesterday" | "7d" | "30d" | "custom" | "date" | "range">("all");
  const [rangeDate, setRangeDate] = useState(""); // for range === "date"
  const [rangeFrom, setRangeFrom] = useState(""); // for range === "range"
  const [rangeTo, setRangeTo] = useState("");
  const [customDays, setCustomDays] = useState(14); // for range === "custom": "last N days"
  const [now, setNow] = useState(() => Date.now());
  const [viewingReport, setViewingReport] = useState<any | null>(null);
  const [openingReport, setOpeningReport] = useState<string | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [dismissedFollowUps, setDismissedFollowUps] = useState<Set<string>>(new Set());

  // The moment the employee last looked at their leads, frozen for this visit so the "new" badge
  // doesn't vanish the instant the tab opens. Advances only when they leave.
  const lastSeenRef = useRef<number>(0);
  useEffect(() => {
    if (isAdmin) return;
    lastSeenRef.current = Number(localStorage.getItem(SEEN_KEY) || 0);
    return () => {
      localStorage.setItem(SEEN_KEY, String(Date.now()));
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // New-lead badge, surfaced to the parent tab/nav: leads assigned to me since I last viewed this tab.
  useEffect(() => {
    if (isAdmin || !onNewLeadsCount) return;
    const n = leads.filter((l) => l.assignedAt && new Date(l.assignedAt).getTime() > lastSeenRef.current).length;
    onNewLeadsCount(n);
  }, [leads, isAdmin, onNewLeadsCount]);

  // Follow-ups the employee scheduled that have come due, shown as a popup until dismissed or rescheduled.
  const dueFollowUps = useMemo(() => {
    if (isAdmin) return [];
    return leads.filter(
      (l) => l.status === "FOLLOW_UP" && l.followUpAt && new Date(l.followUpAt).getTime() <= now && !dismissedFollowUps.has(`${l.id}:${l.followUpAt}`)
    );
  }, [leads, isAdmin, now, dismissedFollowUps]);

  // Lock background scroll while the full-screen report is open.
  useEffect(() => {
    if (!viewingReport) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setViewingReport(null); };
    window.addEventListener("keydown", onKey);
    return () => { document.body.style.overflow = prev; window.removeEventListener("keydown", onKey); };
  }, [viewingReport]);
  const [delivery, setDelivery] = useState<Record<string, string>>({}); // lead id -> MessageBot delivery text

  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [picking, setPicking] = useState(false); // employee picker open
  const [pickedEmps, setPickedEmps] = useState<Set<string>>(new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [fresh, setFresh] = useState<Set<string>>(new Set()); // arrived since the page opened
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const knownIds = useRef<Set<string> | null>(null);

  const openReport = async (leadId: string, reportId: string) => {
    setOpeningReport(reportId);
    try {
      const res = await fetch(`/api/leads/${encodeURIComponent(leadId)}/report?reportId=${encodeURIComponent(reportId)}`, { cache: "no-store" });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) throw new Error(data?.error || "Could not load the report");
      setViewingReport(data.report);
    } catch (e: any) {
      setError(e.message || "Could not load the report");
    } finally {
      setOpeningReport(null);
    }
  };

  // silent=true is the background poll: no spinner, no error flash, and anything not
  // seen before is flagged as new.
  const load = useCallback(async (silent = false) => {
    if (!silent) {
      setLoading(true);
      setError("");
    }
    try {
      const res = await fetch("/api/leads", { cache: "no-store" });
      const data = await res.json();
      if (!data.success) throw new Error(data.error || "Could not load leads");
      const list: Lead[] = data.leads;
      const known = knownIds.current;
      if (known) {
        const added = list.filter((l) => !known.has(l.id)).map((l) => l.id);
        if (added.length) setFresh((prev) => new Set([...prev, ...added]));
      }
      knownIds.current = new Set(list.map((l) => l.id));
      setLeads(list);
      setUpdatedAt(new Date());
      setNow(Date.now());
    } catch (e: any) {
      if (!silent) setError(e.message);
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  // HRMS Login Sheet cross-reference: changes much less often than leads, so it's fetched once
  // (not on every poll) and keyed by phone for an O(1) lookup per lead card.
  useEffect(() => {
    fetch("/api/leads/login-sheet", { cache: "no-store" })
      .then((res) => res.json())
      .then((data) => {
        if (data?.success) setLoginSheet(data.matches || {});
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    load();
    const tick = () => document.visibilityState === "visible" && load(true);
    const timer = setInterval(tick, POLL_MS);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [load]);

  useEffect(() => {
    if (!isAdmin) return;
    fetch("/api/lead-employees", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => d.success && setEmployees(d.employees.filter((u: Employee) => u.active)))
      .catch(() => {});
  }, [isAdmin]);

  const patch = async (id: string, body: object) => {
    setBusyId(id);
    setError("");
    try {
      const res = await fetch(`/api/leads/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!data.success) throw new Error(data.error || "Update failed");
      setLeads((prev) => prev.map((l) => (l.id === id ? data.lead : l)));
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusyId(null);
    }
  };

  const assignOne = async (l: Lead, email: string) => {
    if (!email) return patch(l.id, { assignTo: null });
    const emp = employees.find((e) => e.email.toLowerCase() === email);
    if (!window.confirm(`Assign ${l.name} to ${emp?.name || email}?\n\nThe customer and ${emp?.name || "the employee"} will each get a WhatsApp message, same as a website lead.`)) return;
    await patch(l.id, { assignTo: email });
    setNotice(`${l.name} assigned to ${emp?.name || email}. WhatsApp messages sent.`);
  };

  // Junk lead -> picks a random active employee, assigns it to them, and moves it back to New.
  const autoAssignJunk = async (l: Lead) => {
    if (!employees.length) return setError("No active employees to assign to");
    const emp = employees[Math.floor(Math.random() * employees.length)];
    if (!window.confirm(`Move ${l.name} out of Junk and assign to ${emp.name} as a new lead?`)) return;
    setBusyId(l.id);
    setError("");
    try {
      const r1 = await fetch(`/api/leads/${l.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "NEW" }),
      });
      const d1 = await r1.json();
      if (!d1.success) throw new Error(d1.error || "Could not update status");
      const r2 = await fetch(`/api/leads/${l.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ assignTo: emp.email }),
      });
      const d2 = await r2.json();
      if (!d2.success) throw new Error(d2.error || "Could not assign");
      setLeads((prev) => prev.map((x) => (x.id === l.id ? d2.lead : x)));
      setNotice(`${l.name} moved out of Junk and assigned to ${emp.name}. WhatsApp messages sent.`);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusyId(null);
    }
  };

  // Exports what is on screen (after the tab and filters), or only the ticked leads if any are ticked.
  const exportExcel = async () => {
    const list = selected.size ? visible.filter((l) => selected.has(l.id)) : visible;
    if (!list.length) return setError("No leads to export");
    setExporting(true);
    try {
      await downloadLeadsExcel(list, kindTab === "all" ? "leads" : `leads-${kindTab}`);
    } catch (e: any) {
      setError(e.message || "Could not create the Excel file");
    } finally {
      setExporting(false);
    }
  };

  const askDelete = (ids: string[], label: string) => setConfirmDelete({ ids, label });

  // Close the reason menu on an outside click or Escape.
  useEffect(() => {
    if (!reasonMenuOpen) return;
    const onClick = (e: MouseEvent) => {
      if (reasonMenuRef.current && !reasonMenuRef.current.contains(e.target as Node)) setReasonMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setReasonMenuOpen(false);
    document.addEventListener("mousedown", onClick);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onClick);
      window.removeEventListener("keydown", onKey);
    };
  }, [reasonMenuOpen]);

  useEffect(() => {
    if (!confirmDelete) return;
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setConfirmDelete(null);
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [confirmDelete]);

  const runDelete = async () => {
    if (!confirmDelete) return;
    setDeleting(true);
    setError("");
    try {
      const res = await fetch("/api/leads/bulk", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ leadIds: confirmDelete.ids }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) throw new Error(data?.error || "Delete failed");
      const gone = new Set(confirmDelete.ids);
      setLeads((prev) => prev.filter((l) => !gone.has(l.id)));
      knownIds.current = new Set([...(knownIds.current || [])].filter((id) => !gone.has(id)));
      setSelected((prev) => new Set([...prev].filter((id) => !gone.has(id))));
      setNotice(`Deleted ${confirmDelete.ids.length} lead${confirmDelete.ids.length > 1 ? "s" : ""}. Credit reports were kept.`);
      setConfirmDelete(null);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setDeleting(false);
    }
  };

  const checkDelivery = async (id: string) => {
    setBusyId(id);
    try {
      const res = await fetch(`/api/leads/${encodeURIComponent(id)}/delivery`, { cache: "no-store" });
      const data = await res.json();
      setDelivery((d) => ({ ...d, [id]: data.success ? data.delivery : data.error || "Could not check" }));
    } catch {
      setDelivery((d) => ({ ...d, [id]: "Could not check" }));
    } finally {
      setBusyId(null);
    }
  };

  const toggle = (id: string) =>
    setSelected((prev) => {
      const n = new Set(prev);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const assignEvenly = async () => {
    setBulkBusy(true);
    setError("");
    try {
      const res = await fetch("/api/leads/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ leadIds: [...selected], employeeEmails: [...pickedEmps] }),
      });
      const data = await res.json();
      if (!data.success) throw new Error(data.error || "Assignment failed");
      const r = data.result;
      const names = new Map(employees.map((e) => [e.email.toLowerCase(), e.name]));
      const parts = Object.entries(r.assigned).map(([em, n]) => `${names.get(em) || em}: ${n}`);
      let msg = `Assigned — ${parts.join(", ")}. WhatsApp sent for ${r.notified ?? 0} customer(s).`;
      if (r.keptWithOwner.length) msg += ` ${r.keptWithOwner.length} repeat customer(s) stayed with their current employee.`;
      setNotice(msg);
      setSelected(new Set());
      setPicking(false);
      await load(true);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBulkBusy(false);
    }
  };

  // A junk lead (failed the website's auto-CRIF gate) stays out of the main queue, stats and
  // counts by default — it only shows up when the Junk status filter is explicitly picked, the
  // same way a mail client keeps spam out of the inbox count.
  const nonJunkLeads = useMemo(() => leads.filter((l) => l.status !== "JUNK"), [leads]);
  const junkCount = leads.length - nonJunkLeads.length;
  const junkLeads = useMemo(() => leads.filter((l) => l.status === "JUNK"), [leads]);
  // How many junk leads failed the auto-CRIF gate for each reason, so the Junk tab can filter by why.
  const reasonCount = useMemo(() => {
    const c: Record<string, number> = {};
    for (const l of junkLeads) if (l.qualificationReason) c[l.qualificationReason] = (c[l.qualificationReason] || 0) + 1;
    return c;
  }, [junkLeads]);

  const kinds = useMemo(() => new Map(nonJunkLeads.map((l) => [l.id, leadKinds(l)])), [nonJunkLeads]);
  const kindCount = useMemo(() => {
    const c = { all: nonJunkLeads.length, eligibility: 0, details: 0, other: 0 };
    for (const l of nonJunkLeads) for (const k of kinds.get(l.id) || []) c[k]++;
    return c;
  }, [nonJunkLeads, kinds]);

  const scored = useMemo(() => new Map(nonJunkLeads.map((l) => [l.id, leadScore(l, now)])), [nonJunkLeads, now]);

  // Everywhere else filters nonJunkLeads; only the Junk status filter itself reaches into the
  // full list to show the leads that got routed there.
  const filterBase = useMemo(() => (statusF === "JUNK" ? junkLeads : nonJunkLeads), [junkLeads, nonJunkLeads, statusF]);

  // The date window the range controls describe, shared by the visible list, the stats, and the
  // by-page breakdown so "set a duration" means the same thing everywhere on the panel.
  const rangeWindow = useMemo(() => {
    const startOfToday = new Date(now).setHours(0, 0, 0, 0);
    let since = 0;
    let until = Infinity;
    if (range === "today") {
      since = startOfToday;
    } else if (range === "yesterday") {
      since = startOfToday - 86400000;
      until = startOfToday;
    } else if (range === "7d") {
      since = now - 7 * 86400000;
    } else if (range === "30d") {
      since = now - 30 * 86400000;
    } else if (range === "custom") {
      since = now - Math.max(1, customDays || 1) * 86400000;
    } else if (range === "date" && rangeDate) {
      since = new Date(rangeDate).setHours(0, 0, 0, 0);
      until = since + 86400000;
    } else if (range === "range" && (rangeFrom || rangeTo)) {
      since = rangeFrom ? new Date(rangeFrom).setHours(0, 0, 0, 0) : 0;
      until = rangeTo ? new Date(rangeTo).setHours(0, 0, 0, 0) + 86400000 : Infinity;
    }
    return { since, until };
  }, [range, rangeDate, rangeFrom, rangeTo, customDays, now]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const { since, until } = rangeWindow;
    const list = filterBase.filter((l) => {
      if (filter === "unassigned" && l.assignedToEmail) return false;
      if (filter !== "all" && filter !== "unassigned" && l.assignedToEmail !== filter) return false;
      if (statusF !== "all" && statusF !== "JUNK" && l.status !== statusF) return false;
      if (statusF === "JUNK" && selectedReasons.size > 0) {
        const picked = !!l.qualificationReason && selectedReasons.has(l.qualificationReason);
        if (reasonInvert ? picked : !picked) return false;
      }
      if (statusF === "JUNK" && minScoreOn && !(l.cibilScore != null && l.cibilScore >= minScore)) return false;
      if (kindTab !== "all" && !kinds.get(l.id)?.includes(kindTab)) return false;
      if (reportOnly && !l.reports.length) return false;
      if (loginSheetOnly && !loginSheet[phoneKey(l.phone)]) return false;
      if (tierF === "hot" && scored.get(l.id)?.tier !== "hot") return false;
      if (since || until < Infinity) {
        const t = l.createdAt ? new Date(l.createdAt).getTime() : NaN;
        if (!Number.isFinite(t) || t < since || t >= until) return false;
      }
      return !q || `${l.name} ${l.phone} ${l.requirement} ${l.assignedToName || ""}`.toLowerCase().includes(q);
    });
    // Recency for sorting: whichever is later, when the lead was created or last (re)assigned —
    // so a lead auto-assigned out of Junk reads as a fresh new lead for its new owner, not an old one.
    const t = (l: Lead) =>
      Math.max(l.createdAt ? new Date(l.createdAt).getTime() : 0, l.assignedAt ? new Date(l.assignedAt).getTime() : 0);
    return list.sort((a, b) => {
      if (sort === "oldest") return t(a) - t(b);
      if (sort === "salary") return (b.netSalary ?? 0) - (a.netSalary ?? 0) || t(b) - t(a);
      if (sort === "hot") return (scored.get(b.id)?.score ?? 0) - (scored.get(a.id)?.score ?? 0) || t(b) - t(a);
      if (sort === "noRemarks") return Number(!!a.remarks?.trim()) - Number(!!b.remarks?.trim()) || t(b) - t(a);
      return t(b) - t(a);
    });
  }, [filterBase, filter, query, sort, statusF, selectedReasons, reasonInvert, minScoreOn, minScore, tierF, rangeWindow, scored, now, kindTab, reportOnly, loginSheetOnly, loginSheet, kinds]);

  const stats = useMemo(() => {
    const today = new Date(now).setHours(0, 0, 0, 0);
    return {
      total: nonJunkLeads.length,
      today: nonJunkLeads.filter((l) => l.createdAt && new Date(l.createdAt).getTime() >= today).length,
      hot: nonJunkLeads.filter((l) => scored.get(l.id)?.tier === "hot").length,
      withReport: nonJunkLeads.filter((l) => l.reports.length > 0).length,
      stale: nonJunkLeads.filter((l) => isStale(l, now)).length,
    };
  }, [nonJunkLeads, scored, now]);

  // Which website page each lead's enquiry came from, counted over the same date window the
  // range controls describe above — so "set a duration" also drives this breakdown.
  const [showPageBreakdown, setShowPageBreakdown] = useState(false);
  const pageBreakdown = useMemo(() => {
    const { since, until } = rangeWindow;
    const counts = new Map<string, number>();
    for (const l of nonJunkLeads) {
      if (since || until < Infinity) {
        const t = l.createdAt ? new Date(l.createdAt).getTime() : NaN;
        if (!Number.isFinite(t) || t < since || t >= until) continue;
      }
      const key = l.pagePath || "Unknown page";
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    const rows = Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
    const total = rows.reduce((sum, [, n]) => sum + n, 0);
    return { rows, total };
  }, [nonJunkLeads, rangeWindow]);

  const unassigned = nonJunkLeads.filter((l) => !l.assignedToEmail).length;
  const perEmployee = pickedEmps.size ? Math.ceil(selected.size / pickedEmps.size) : 0;
  const field =
    "min-h-[44px] bg-slate-50 border border-slate-200 rounded-xl px-3 text-base sm:text-xs font-medium text-slate-900 focus:outline-none focus:border-[#FF5A00] focus:ring-2 focus:ring-[#FF5A00]/20";

  return (
    <div className="space-y-4 animate-fadeIn">
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        {[
          { label: "Total leads", value: stats.total, onClick: () => { setTierF("all"); setRange("all"); setFilter("all"); setReportOnly(false); setKindTab("all"); } },
          { label: "Today", value: stats.today, onClick: () => { setRange("today"); setTierF("all"); } },
          ...(isAdmin ? [{ label: "Unassigned", value: unassigned, warn: unassigned > 0, onClick: () => setFilter("unassigned") }] : []),
          { label: "With CIBIL report", value: stats.withReport, onClick: () => setReportOnly(true) },
          { label: "Hot", value: stats.hot, hot: true, onClick: () => { setTierF("hot"); setSort("hot"); } },
          { label: "Untouched 24h+", value: stats.stale, onClick: () => { setStatusF("NEW"); setSort("oldest"); setRange("all"); } },
          { label: "Junk", value: junkCount, onClick: () => setStatusF("JUNK") },
          ...(isAdmin ? [{ label: "By page", value: pageBreakdown.rows.length, onClick: () => setShowPageBreakdown((v) => !v) }] : []),
        ].map((c: { label: string; value: number; hot?: boolean; warn?: boolean; onClick: () => void }) => (
          <button
            key={c.label}
            onClick={c.onClick}
            className="min-h-[44px] text-left bg-white border border-slate-200/90 rounded-2xl px-4 py-3 shadow-sm cursor-pointer hover:border-[#FF5A00]/50"
          >
            <span className="block text-[11px] font-semibold text-slate-500">{c.label}</span>
            <span className={`block text-2xl font-bold ${c.hot ? "text-orange-600" : c.warn ? "text-red-600" : "text-[#2E2E2E]"}`}>{c.value}</span>
          </button>
        ))}
      </div>

      {isAdmin && showPageBreakdown && (
        <div className="bg-white border border-slate-200/90 rounded-2xl p-4 shadow-sm space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">
              Leads by page {pageBreakdown.total ? `(${pageBreakdown.total} in this range)` : ""}
            </h3>
            <button onClick={() => setShowPageBreakdown(false)} className="text-slate-400 hover:text-slate-600 cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>
          {pageBreakdown.rows.length === 0 ? (
            <p className="text-xs text-slate-500">No leads in the selected date range.</p>
          ) : (
            <div className="space-y-1.5">
              {pageBreakdown.rows.map(([page, count]) => (
                <div key={page} className="flex items-center gap-3">
                  <span className="text-xs font-medium text-slate-700 w-48 sm:w-64 shrink-0 truncate" title={page}>
                    {page}
                  </span>
                  <div className="flex-1 h-2 rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className="h-full bg-[#FF5A00] rounded-full"
                      style={{ width: `${pageBreakdown.total ? (count / pageBreakdown.rows[0][1]) * 100 : 0}%` }}
                    />
                  </div>
                  <span className="text-xs font-bold text-slate-900 w-10 text-right shrink-0">{count}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <div role="tablist" aria-label="Lead type" className="flex gap-2 overflow-x-auto -mx-1 px-1 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {(
          [
            ["all", "All leads"],
            ["eligibility", "Eligibility check"],
            ["details", "Leave details form"],
            ...(kindCount.other > 0 ? ([["other", "Calculator / other"]] as const) : []),
          ] as [KindTab, string][]
        ).map(([k, label]) => (
          <button
            key={k}
            role="tab"
            aria-selected={kindTab === k}
            onClick={() => setKindTab(k)}
            className={`shrink-0 whitespace-nowrap min-h-[44px] px-4 inline-flex items-center gap-2 rounded-full text-xs font-bold cursor-pointer border transition-colors ${
              kindTab === k ? "bg-[#2E2E2E] text-white border-[#2E2E2E]" : "bg-white text-slate-700 border-slate-200 hover:border-[#FF5A00]/50"
            }`}
          >
            {label}
            <span className={`rounded-full px-2 py-0.5 text-[10px] ${kindTab === k ? "bg-white/20" : "bg-slate-100 text-slate-600"}`}>{kindCount[k]}</span>
          </button>
        ))}
      </div>

      <div className="flex flex-col md:flex-row gap-3 bg-white border border-slate-200/90 p-3 sm:p-4 rounded-3xl shadow-sm">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search name, mobile, requirement…"
            className={`${field} w-full pl-10`}
          />
        </div>
        {isAdmin && (
          <select value={filter} onChange={(e) => setFilter(e.target.value)} className={`${field} w-full md:w-auto`} aria-label="Filter leads">
            <option value="all">All leads ({leads.length})</option>
            <option value="unassigned">Unassigned ({unassigned})</option>
            {employees.map((e) => (
              <option key={e.email} value={e.email.toLowerCase()}>
                {e.name}
              </option>
            ))}
          </select>
        )}
        <button
          onClick={() => load()}
          disabled={loading}
          className="min-h-[44px] px-4 inline-flex items-center justify-center gap-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold rounded-xl cursor-pointer w-full md:w-auto"
        >
          {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
          Refresh
        </button>
        {isAdmin && (
          <button
            onClick={exportExcel}
            disabled={exporting || visible.length === 0}
            title={selected.size ? "Download the ticked leads" : "Download the leads shown"}
            className="min-h-[44px] px-4 inline-flex items-center justify-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold rounded-xl cursor-pointer w-full md:w-auto"
          >
            {exporting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
            Excel ({selected.size || visible.length})
          </button>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <select value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} className={`${field} flex-1 min-w-[9.5rem] sm:flex-none`} aria-label="Sort leads">
          <option value="hot">Sort: Hottest first</option>
          <option value="newest">Sort: Newest first</option>
          <option value="oldest">Sort: Oldest first</option>
          <option value="salary">Sort: Salary high → low</option>
          <option value="noRemarks">Sort: No remarks first</option>
        </select>
        <select value={range} onChange={(e) => setRange(e.target.value as typeof range)} className={`${field} flex-1 min-w-[9.5rem] sm:flex-none`} aria-label="Date range">
          <option value="all">Any date</option>
          <option value="today">Today</option>
          <option value="yesterday">Yesterday</option>
          <option value="7d">Last 7 days</option>
          <option value="30d">Last 30 days</option>
          <option value="custom">Last N days…</option>
          <option value="date">Specific date…</option>
          <option value="range">Date range…</option>
        </select>
        {range === "custom" && (
          <input
            type="number"
            min={1}
            max={365}
            value={customDays}
            onChange={(e) => setCustomDays(Math.max(1, Math.min(365, Number(e.target.value) || 1)))}
            className={`${field} w-24 flex-none`}
            aria-label="Number of days"
          />
        )}
        {range === "date" && (
          <input
            type="date"
            value={rangeDate}
            onChange={(e) => setRangeDate(e.target.value)}
            className={`${field} flex-1 min-w-[9.5rem] sm:flex-none`}
            aria-label="Pick a date"
          />
        )}
        {range === "range" && (
          <>
            <input
              type="date"
              value={rangeFrom}
              onChange={(e) => setRangeFrom(e.target.value)}
              className={`${field} flex-1 min-w-[8rem] sm:flex-none`}
              aria-label="From date"
            />
            <input
              type="date"
              value={rangeTo}
              onChange={(e) => setRangeTo(e.target.value)}
              className={`${field} flex-1 min-w-[8rem] sm:flex-none`}
              aria-label="To date"
            />
          </>
        )}
        <select
          value={statusF}
          onChange={(e) => { setStatusF(e.target.value as typeof statusF); setSelectedReasons(new Set()); setReasonInvert(false); setMinScoreOn(false); }}
          className={`${field} flex-1 min-w-[9.5rem] sm:flex-none`}
          aria-label="Status"
        >
          <option value="all">Any status</option>
          {STATUSES.map((st) => (
            <option key={st} value={st}>
              {STATUS_LABEL[st]}
            </option>
          ))}
        </select>
        {statusF === "JUNK" && (
          <div className="relative" ref={reasonMenuRef}>
            <button
              type="button"
              onClick={() => setReasonMenuOpen((v) => !v)}
              aria-haspopup="listbox"
              aria-expanded={reasonMenuOpen}
              className={`${field} flex-1 min-w-[11rem] sm:flex-none inline-flex items-center justify-between gap-2 cursor-pointer`}
            >
              <span className="truncate">
                {selectedReasons.size === 0
                  ? "Any reason it's junk"
                  : `${reasonInvert ? "Not: " : ""}${selectedReasons.size} reason${selectedReasons.size > 1 ? "s" : ""}`}
              </span>
              <span className="text-slate-400">▾</span>
            </button>
            {reasonMenuOpen && (
              <div
                role="listbox"
                className="absolute z-20 mt-1 w-72 max-w-[85vw] bg-white border border-slate-200 rounded-xl shadow-lg p-2 space-y-1"
              >
                <div className="flex items-center justify-between gap-2 px-1 pb-1 border-b border-slate-100">
                  <button
                    type="button"
                    onClick={() => setSelectedReasons(new Set(QUALIFICATION_REASONS))}
                    className="text-[11px] font-bold text-[#FF5A00] cursor-pointer"
                  >
                    Select all
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedReasons(new Set())}
                    className="text-[11px] font-bold text-slate-500 cursor-pointer"
                  >
                    Clear
                  </button>
                </div>
                {QUALIFICATION_REASONS.map((r) => {
                  const on = selectedReasons.has(r);
                  return (
                    <label
                      key={r}
                      className="flex items-center gap-2 px-1 py-1.5 rounded-lg hover:bg-slate-50 cursor-pointer text-sm"
                    >
                      <input
                        type="checkbox"
                        checked={on}
                        onChange={() =>
                          setSelectedReasons((prev) => {
                            const n = new Set(prev);
                            if (n.has(r)) n.delete(r);
                            else n.add(r);
                            return n;
                          })
                        }
                        className="w-4 h-4 accent-[#FF5A00] shrink-0"
                      />
                      <span className="flex-1 text-slate-800">{QUALIFICATION_REASON_LABEL[r]}</span>
                      <span className="text-[11px] text-slate-400 shrink-0">({reasonCount[r] || 0})</span>
                    </label>
                  );
                })}
                <div className="border-t border-slate-100 pt-1.5">
                  <button
                    type="button"
                    onClick={() => setReasonInvert((v) => !v)}
                    aria-pressed={reasonInvert}
                    className={`w-full min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-lg text-xs font-bold cursor-pointer border ${
                      reasonInvert ? "bg-[#2E2E2E] text-white border-[#2E2E2E]" : "bg-white text-slate-700 border-slate-200"
                    }`}
                  >
                    {reasonInvert ? "Showing: all EXCEPT picked reasons" : "Show all except picked reasons"}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
        {statusF === "JUNK" && (
          <div
            className={`min-h-[44px] px-3 inline-flex items-center gap-2 rounded-xl text-xs font-bold border ${
              minScoreOn ? "bg-[#2E2E2E] text-white border-[#2E2E2E]" : "bg-white text-slate-700 border-slate-200"
            }`}
          >
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={minScoreOn}
                onChange={(e) => setMinScoreOn(e.target.checked)}
                className="w-4 h-4 accent-[#FF5A00]"
              />
              CIBIL ≥
            </label>
            <input
              type="number"
              value={minScore}
              onChange={(e) => setMinScore(Number(e.target.value) || 0)}
              className={`w-16 rounded-lg border px-1.5 py-1 text-xs font-bold ${
                minScoreOn ? "bg-white text-slate-800 border-slate-300" : "bg-slate-50 text-slate-700 border-slate-200"
              }`}
              aria-label="Minimum CIBIL score"
            />
          </div>
        )}
        <button
          onClick={() => setTierF((t) => (t === "hot" ? "all" : "hot"))}
          aria-pressed={tierF === "hot"}
          className={`min-h-[44px] px-4 inline-flex items-center gap-1.5 rounded-xl text-xs font-bold cursor-pointer border ${
            tierF === "hot" ? "bg-orange-500 text-white border-orange-500" : "bg-white text-slate-700 border-slate-200"
          }`}
        >
          <Flame className="w-3.5 h-3.5" /> Hot only
        </button>
        <button
          onClick={() => setReportOnly((v) => !v)}
          aria-pressed={reportOnly}
          className={`min-h-[44px] px-4 inline-flex items-center gap-1.5 rounded-xl text-xs font-bold cursor-pointer border ${
            reportOnly ? "bg-[#FF5A00] text-white border-[#FF5A00]" : "bg-white text-slate-700 border-slate-200"
          }`}
        >
          <FileText className="w-3.5 h-3.5" /> Has CIBIL report
        </button>
        <button
          onClick={() => setLoginSheetOnly((v) => !v)}
          aria-pressed={loginSheetOnly}
          title="Only leads that have a row in the HRMS Login Sheet (a file was sent to a bank)"
          className={`min-h-[44px] px-4 inline-flex items-center gap-1.5 rounded-xl text-xs font-bold cursor-pointer border ${
            loginSheetOnly ? "bg-[#FF5A00] text-white border-[#FF5A00]" : "bg-white text-slate-700 border-slate-200"
          }`}
        >
          <Landmark className="w-3.5 h-3.5" /> In login sheet
        </button>
        {(statusF !== "all" || selectedReasons.size > 0 || tierF !== "all" || range !== "all" || query || reportOnly || loginSheetOnly || kindTab !== "all" || filter !== "all") && (
          <button
            onClick={() => {
              setStatusF("all");
              setSelectedReasons(new Set());
              setReasonInvert(false);
              setTierF("all");
              setRange("all");
              setRangeDate("");
              setRangeFrom("");
              setRangeTo("");
              setQuery("");
              setReportOnly(false);
              setLoginSheetOnly(false);
              setKindTab("all");
              setFilter("all");
            }}
            className="min-h-[44px] px-3 text-xs font-bold text-[#FF5A00] cursor-pointer"
          >
            Reset filters
          </button>
        )}
        <span className="w-full sm:w-auto sm:ml-auto text-[11px] text-slate-500">
          Showing {visible.length} of {leads.length}
        </span>
      </div>

      {error && <p className="text-sm font-semibold text-red-600 bg-red-50 border border-red-100 rounded-xl px-4 py-3">{error}</p>}

      {notice && (
        <p className="flex items-start justify-between gap-3 text-sm font-semibold text-emerald-800 bg-emerald-50 border border-emerald-100 rounded-xl px-4 py-3">
          <span>{notice}</span>
          <button onClick={() => setNotice("")} aria-label="Dismiss" className="min-h-[44px] min-w-[44px] -my-3 -mr-3 inline-flex items-center justify-center cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </p>
      )}

      {fresh.size > 0 && (
        <p className="flex items-center justify-between gap-3 text-sm font-semibold text-[#2E2E2E] bg-[#FF5A00]/10 border border-[#FF5A00]/30 rounded-xl px-4 py-3" role="status">
          <span>
            {fresh.size} new lead{fresh.size > 1 ? "s" : ""} just arrived
          </span>
          <button onClick={() => setFresh(new Set())} className="min-h-[44px] px-2 text-xs font-bold text-[#FF5A00] cursor-pointer">
            Mark as seen
          </button>
        </p>
      )}

      <div className="flex items-center justify-between gap-3 text-[11px] text-slate-500 px-1">
        <span className="inline-flex items-center gap-1.5">
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" /> Live
          {updatedAt ? ` · updated ${updatedAt.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}` : ""}
        </span>
        {isAdmin && visible.length > 0 && (
          <button
            onClick={() =>
              setSelected((prev) => {
                const ids = visible.map((l) => l.id);
                const all = ids.every((id) => prev.has(id));
                const n = new Set(prev);
                ids.forEach((id) => (all ? n.delete(id) : n.add(id)));
                return n;
              })
            }
            className="min-h-[44px] px-2 text-xs font-bold text-[#FF5A00] cursor-pointer"
          >
            {visible.every((l) => selected.has(l.id)) ? "Clear selection" : `Select all shown (${visible.length})`}
          </button>
        )}
      </div>

      {loading && leads.length === 0 && (
        <ul className="space-y-3" aria-hidden="true">
          {[0, 1, 2, 3].map((i) => (
            <li key={i} className="bg-white border border-slate-200/90 rounded-3xl p-5 space-y-3 animate-pulse">
              <div className="h-4 w-1/3 bg-slate-100 rounded" />
              <div className="h-3 w-2/3 bg-slate-100 rounded" />
              <div className="h-3 w-1/2 bg-slate-100 rounded" />
            </li>
          ))}
        </ul>
      )}

      {!loading && visible.length === 0 && (
        <p className="text-center text-sm text-slate-500 bg-white border border-slate-200/90 rounded-3xl py-12">
          {isAdmin ? "No leads match." : "No leads have been assigned to you yet."}
        </p>
      )}

      <ul className="space-y-3">
        {visible.map((l) => {
          const digits = l.phone.replace(/\D/g, "").slice(-10);
          return (
            <li
              key={l.id}
              className={`bg-white border rounded-3xl p-4 sm:p-5 shadow-sm ${
                fresh.has(l.id) ? "border-[#FF5A00] ring-2 ring-[#FF5A00]/20" : selected.has(l.id) ? "border-[#FF5A00]/60" : "border-slate-200/90"
              }`}
            >
              <div className="flex items-start gap-2 sm:gap-3">
                {isAdmin && (
                  <label className="min-h-[44px] min-w-[32px] -mt-3 -ml-1 inline-flex items-center justify-center cursor-pointer shrink-0">
                    <input
                      type="checkbox"
                      checked={selected.has(l.id)}
                      onChange={() => toggle(l.id)}
                      aria-label={`Select ${l.name}`}
                      className="w-4 h-4 accent-[#FF5A00]"
                    />
                  </label>
                )}
                <div className="min-w-0 flex-1 flex flex-col xl:flex-row xl:items-start xl:justify-between gap-4">
                <div className="min-w-0 flex-1 space-y-1">
                  <button
                    type="button"
                    onClick={() => setDetailId(l.id)}
                    className="font-bold text-[#2E2E2E] break-words text-left cursor-pointer hover:text-[#FF5A00] hover:underline underline-offset-2"
                  >
                    {l.name}
                    {scored.get(l.id)?.tier === "hot" && (
                      <span className="ml-2 align-middle inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide bg-orange-100 text-orange-700 rounded-full px-2 py-0.5">
                        <Flame className="w-3 h-3" /> Hot
                      </span>
                    )}
                    {scored.get(l.id)?.tier === "warm" && (
                      <span className="ml-2 align-middle text-[10px] font-bold uppercase tracking-wide bg-amber-50 text-amber-700 rounded-full px-2 py-0.5">Warm</span>
                    )}
                    {isStale(l, now) && (
                      <span className="ml-2 align-middle text-[10px] font-bold uppercase tracking-wide bg-red-50 text-red-600 rounded-full px-2 py-0.5">Untouched 24h+</span>
                    )}
                    {fresh.has(l.id) && (
                      <span className="ml-2 align-middle text-[10px] font-bold uppercase tracking-wide bg-[#FF5A00] text-white rounded-full px-2 py-0.5">New</span>
                    )}
                  </button>
                  {loginSheet[phoneKey(l.phone)]?.pan[0] && (
                    <span
                      title="PAN on file in the HRMS Login Sheet"
                      className="inline-flex items-center gap-1 text-[11px] font-mono font-bold tracking-wide bg-slate-100 text-slate-700 rounded px-1.5 py-0.5"
                    >
                      <Landmark className="w-3 h-3" /> PAN {loginSheet[phoneKey(l.phone)].pan[0]}
                    </span>
                  )}
                  <p className="text-xs text-slate-600">
                    {l.requirement} · Salary {rupees(l.netSalary)} · EMI {rupees(l.ongoingEmi)} · Outstanding {rupees(l.totalOutstanding)}
                    {l.city ? ` · ${l.city}` : ""}
                    {l.pagePath ? ` · from ${l.pagePath}` : ""}
                  </p>
                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                    {(kinds.get(l.id) || []).map((k) => (
                      <span key={k} className={`text-[10px] font-bold uppercase tracking-wide border rounded-full px-2 py-0.5 ${KIND_STYLE[k]}`}>
                        {LEAD_KIND_LABEL[k]}
                      </span>
                    ))}
                    <span className="text-[11px] text-slate-500">
                      {fmtDate(l.createdAt)}
                      {l.assignedToName ? ` · Assigned to ${l.assignedToName}${l.assignedToPhone ? ` (${l.assignedToPhone})` : ""}` : ""}
                    </span>
                    {!l.assignedToName && <span className="text-[10px] font-bold uppercase tracking-wide bg-red-50 text-red-600 rounded-full px-2 py-0.5">Unassigned</span>}
                  </div>
                  {l.status === "JUNK" && (
                    <div className="flex flex-wrap items-center gap-1.5 pt-1">
                      {junkReasons(l).map((r) => (
                        <span key={r} className="text-[10px] font-bold uppercase tracking-wide bg-red-50 text-red-600 rounded-full px-2 py-0.5">
                          {QUALIFICATION_REASON_LABEL[r] || r}
                        </span>
                      ))}
                      {l.reports.length === 0 && l.cibilScore != null && (
                        <span className="text-[11px] text-slate-600">
                          {l.bureau ? `${l.bureau.toUpperCase()} ` : ""}CIBIL {l.cibilScore}
                          {l.overdueAmount != null && l.overdueAmount > 0 ? ` · Overdue ${rupees(l.overdueAmount)}` : ""}
                          {" "}(auto-gate summary, no saved report)
                        </span>
                      )}
                    </div>
                  )}
                  {l.assignedToEmail && (
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <span
                        title={l.welcomeError || undefined}
                        className={`text-[10px] font-bold uppercase tracking-wide rounded-full px-2 py-0.5 ${
                          l.welcomeStatus === "SENT"
                            ? "bg-emerald-50 text-emerald-700"
                            : l.welcomeStatus === "FAILED"
                              ? "bg-red-50 text-red-600"
                              : "bg-slate-100 text-slate-600"
                        }`}
                      >
                        {l.welcomeStatus === "SENT"
                          ? "WhatsApp sent to customer"
                          : l.welcomeStatus === "FAILED"
                            ? "WhatsApp failed"
                            : l.welcomeStatus === "SKIPPED"
                              ? "WhatsApp not sent"
                              : "WhatsApp pending"}
                      </span>
                      {l.welcomeStatus !== "SENT" && l.welcomeError && (
                        <span className="text-[11px] text-slate-500">{l.welcomeError}</span>
                      )}
                      <span
                        title={l.employeeNotifyError || undefined}
                        className={`text-[10px] font-bold uppercase tracking-wide rounded-full px-2 py-0.5 ${
                          l.employeeNotifyStatus === "SENT"
                            ? "bg-emerald-50 text-emerald-700"
                            : l.employeeNotifyStatus === "FAILED"
                              ? "bg-red-50 text-red-600"
                              : "bg-slate-100 text-slate-600"
                        }`}
                      >
                        {l.employeeNotifyStatus === "SENT"
                          ? "Employee notified"
                          : l.employeeNotifyStatus === "FAILED"
                            ? "Employee message failed"
                            : l.employeeNotifyStatus === "SKIPPED"
                              ? "Employee not messaged"
                              : "Employee pending"}
                      </span>
                      {l.employeeNotifyStatus !== "SENT" && l.employeeNotifyError && (
                        <span className="text-[11px] text-slate-500">{l.employeeNotifyError}</span>
                      )}
                      {l.welcomeStatus === "SENT" && l.welcomeCampaignId && (
                        <button
                          onClick={() => checkDelivery(l.id)}
                          disabled={busyId === l.id}
                          className="min-h-[44px] sm:min-h-0 text-xs font-bold text-[#FF5A00] hover:underline cursor-pointer disabled:opacity-60"
                        >
                          {delivery[l.id] ? `Delivery: ${delivery[l.id]}` : "Check delivery"}
                        </button>
                      )}
                      <button
                        onClick={() => patch(l.id, { resendWelcome: true })}
                        disabled={busyId === l.id}
                        className="min-h-[44px] sm:min-h-0 text-xs font-bold text-[#FF5A00] hover:underline cursor-pointer disabled:opacity-60"
                      >
                        {l.welcomeStatus === "SENT" && l.employeeNotifyStatus === "SENT" ? "Send both again" : "Send now"}
                      </button>
                    </div>
                  )}
                  {(l.reports.length > 0 || l.enquiryCount > 1) && (
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      {l.enquiryCount > 1 && (
                        <span className="text-[10px] font-bold uppercase tracking-wide bg-slate-100 text-slate-700 rounded-full px-2 py-0.5">
                          {l.enquiryCount} enquiries · 1 customer
                        </span>
                      )}
                      {l.reports.slice(0, 3).map((r) => (
                        <button
                          key={r.id}
                          onClick={() => openReport(l.id, r.id)}
                          disabled={openingReport === r.id}
                          className="min-h-[44px] sm:min-h-0 inline-flex items-center gap-1.5 text-xs font-bold text-[#2E2E2E] bg-[#FF5A00]/10 hover:bg-[#FF5A00]/20 rounded-full px-3 py-1.5 cursor-pointer disabled:opacity-60"
                        >
                          {openingReport === r.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileText className="w-3.5 h-3.5" />}
                          {r.bureau ? r.bureau.toUpperCase() : "Report"} {r.creditScore ?? "—"} · {fmtDate(r.createdAt)} · View
                        </button>
                      ))}
                      {l.reports.length > 3 && <span className="text-[11px] text-slate-500">+{l.reports.length - 3} more</span>}
                    </div>
                  )}
                  {loginSheet[phoneKey(l.phone)] && (
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <span
                        title={`PAN: ${loginSheet[phoneKey(l.phone)].pan.join(", ") || "not on file"} · ${loginSheet[phoneKey(l.phone)].banks.join(", ")}`}
                        className={`inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wide rounded-full px-2 py-0.5 ${
                          loginSheet[phoneKey(l.phone)].statuses.includes("DISBURSED")
                            ? "bg-emerald-50 text-emerald-700"
                            : loginSheet[phoneKey(l.phone)].statuses.includes("APPROVED")
                              ? "bg-blue-50 text-blue-700"
                              : loginSheet[phoneKey(l.phone)].statuses.includes("LOGIN")
                                ? "bg-amber-50 text-amber-700"
                                : loginSheet[phoneKey(l.phone)].statuses.every((s) => s === "REJECT")
                                  ? "bg-red-50 text-red-600"
                                  : "bg-slate-100 text-slate-600"
                        }`}
                      >
                        <Landmark className="w-3 h-3" />
                        In login sheet · {loginSheet[phoneKey(l.phone)].statuses.join(", ")}
                      </span>
                    </div>
                  )}
                  {l.activity.length > 1 && (
                    <details className="pt-1 text-[11px] text-slate-600">
                      <summary className="cursor-pointer font-semibold text-slate-500">Activity ({l.activity.length})</summary>
                      <ul className="mt-1 space-y-0.5 pl-1">
                        {l.activity.map((a, i) => (
                          <li key={i}>
                            {fmtDate(a.at)} · {a.type === "credit_report" ? "📄" : "✉️"} {a.label} <span className="text-slate-400">({a.source})</span>
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                  <LeadNotesEditor lead={l} disabled={busyId === l.id} onSave={(body) => patch(l.id, body)} />
                  {digits && (
                    <a
                      href={`tel:+91${digits}`}
                      className="inline-flex items-center gap-1.5 mt-1 min-h-[44px] sm:min-h-0 text-xs font-bold text-[#FF5A00]"
                    >
                      <Phone className="w-3.5 h-3.5" /> {l.phone}
                    </a>
                  )}
                </div>

                <div className="flex flex-wrap sm:flex-nowrap gap-2 xl:shrink-0 xl:self-start">
                  <button
                    type="button"
                    onClick={() => setDetailId(l.id)}
                    className="min-h-[44px] px-4 inline-flex items-center justify-center gap-1.5 bg-[#2E2E2E] hover:bg-[#1c1c1c] text-white text-xs font-bold rounded-xl cursor-pointer flex-1 sm:flex-none xl:w-44"
                  >
                    <FileText className="w-3.5 h-3.5" /> View details
                  </button>
                  {isAdmin && l.status === "JUNK" && (
                    <button
                      type="button"
                      onClick={() => autoAssignJunk(l)}
                      disabled={busyId === l.id}
                      className="min-h-[44px] px-4 inline-flex items-center justify-center gap-1.5 bg-[#FF5A00] hover:bg-[#e65100] text-white text-xs font-bold rounded-xl cursor-pointer flex-1 sm:flex-none xl:w-44 disabled:opacity-60"
                    >
                      <Users className="w-3.5 h-3.5" /> Auto-assign
                    </button>
                  )}
                  {isAdmin && (
                    <select
                      value={l.assignedToEmail || ""}
                      disabled={busyId === l.id}
                      onChange={(e) => assignOne(l, e.target.value)}
                      className={`${field} flex-1 basis-full sm:basis-0 xl:basis-auto min-w-0 xl:flex-none xl:w-44`}
                      aria-label={`Assign ${l.name}`}
                    >
                      <option value="">Unassigned</option>
                      {employees.map((e) => (
                        <option key={e.email} value={e.email.toLowerCase()}>
                          {e.name}
                        </option>
                      ))}
                    </select>
                  )}
                  <select
                    value={l.status}
                    disabled={busyId === l.id}
                    onChange={(e) => patch(l.id, { status: e.target.value })}
                    className={`${field} flex-1 min-w-0 xl:flex-none xl:w-44`}
                    aria-label={`Status for ${l.name}`}
                  >
                    {STATUSES.map((s) => (
                      <option key={s} value={s}>
                        {STATUS_LABEL[s]}
                      </option>
                    ))}
                  </select>
                  {isAdmin && (
                    <button
                      onClick={() => askDelete([l.id], l.name)}
                      aria-label={`Delete ${l.name}`}
                      title="Delete lead"
                      className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl border border-slate-200 text-slate-500 hover:text-red-600 hover:border-red-200 hover:bg-red-50 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
                </div>
              </li>
          );
        })}
      </ul>
      {dueFollowUps.length > 0 && typeof document !== "undefined" && createPortal(
        <div className="fixed bottom-4 right-4 z-[110] w-[calc(100vw-2rem)] max-w-sm space-y-2">
          {dueFollowUps.slice(0, 4).map((l) => {
            const digits = l.phone.replace(/\D/g, "").slice(-10);
            return (
              <div key={l.id} className="bg-white border border-amber-200 shadow-xl rounded-2xl p-4 animate-fadeIn">
                <div className="flex items-start gap-2">
                  <span className="w-8 h-8 shrink-0 rounded-full bg-amber-100 text-amber-700 flex items-center justify-center">
                    <BellRing className="w-4 h-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-bold text-[#2E2E2E]">Follow-up due: {l.name}</p>
                    <p className="text-xs text-slate-500">{fmtDate(l.followUpAt)}</p>
                  </div>
                  <button
                    onClick={() => setDismissedFollowUps((prev) => new Set(prev).add(`${l.id}:${l.followUpAt}`))}
                    aria-label="Dismiss"
                    className="min-h-[32px] min-w-[32px] -mt-1 -mr-1 inline-flex items-center justify-center rounded-full text-slate-400 hover:bg-slate-100 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <div className="flex gap-2 mt-3">
                  {digits && (
                    <a href={`tel:+91${digits}`} className="flex-1 min-h-[36px] inline-flex items-center justify-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl cursor-pointer">
                      <Phone className="w-3.5 h-3.5" /> Call now
                    </a>
                  )}
                  <button
                    onClick={() => setDetailId(l.id)}
                    className="flex-1 min-h-[36px] inline-flex items-center justify-center gap-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-xl cursor-pointer"
                  >
                    Open lead
                  </button>
                </div>
              </div>
            );
          })}
        </div>,
        document.body
      )}
      {detailId && (() => {
        const idx = visible.findIndex((l) => l.id === detailId);
        const lead = idx >= 0 ? visible[idx] : leads.find((l) => l.id === detailId);
        if (!lead) return null;
        return (
          <LeadDetailModal
            lead={lead}
            isAdmin={isAdmin}
            now={now}
            busy={busyId === lead.id}
            onClose={() => setDetailId(null)}
            onPrev={idx > 0 ? () => setDetailId(visible[idx - 1].id) : null}
            onNext={idx >= 0 && idx < visible.length - 1 ? () => setDetailId(visible[idx + 1].id) : null}
            onPatch={(body) => patch(lead.id, body)}
            onDelete={() => {
              setDetailId(null);
              askDelete([lead.id], lead.name);
            }}
            onOpenReport={(reportId) => openReport(lead.id, reportId)}
            openingReportId={openingReport}
          />
        );
      })()}
      {confirmDelete && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-sm"
          onClick={() => !deleting && setConfirmDelete(null)}
        >
          <div
            role="alertdialog"
            aria-modal="true"
            aria-label="Confirm delete"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm bg-white rounded-3xl shadow-2xl border border-slate-200 p-5 space-y-4"
          >
            <div className="flex items-start gap-3">
              <span className="w-9 h-9 shrink-0 rounded-full bg-red-50 text-red-600 flex items-center justify-center">
                <AlertTriangle className="w-4 h-4" />
              </span>
              <div className="min-w-0">
                <h3 className="font-bold text-sm text-[#2E2E2E] break-words">Delete {confirmDelete.label}?</h3>
                <p className="text-xs text-slate-600 mt-1">Removes the enquiries and assignment. This cannot be undone. Credit reports are kept.</p>
              </div>
            </div>
            {error && <p className="text-xs font-semibold text-red-600 bg-red-50 rounded-lg px-3 py-2">{error}</p>}
            <div className="flex justify-end gap-2">
              <button onClick={() => setConfirmDelete(null)} disabled={deleting} className="min-h-[44px] px-3 text-xs font-bold text-slate-700 rounded-xl hover:bg-slate-100 cursor-pointer">
                Cancel
              </button>
              <button onClick={runDelete} disabled={deleting} autoFocus className="min-h-[44px] px-4 inline-flex items-center gap-2 text-xs font-bold text-white bg-red-600 hover:bg-red-700 disabled:opacity-60 rounded-xl cursor-pointer">
                {deleting && <Loader2 className="w-3.5 h-3.5 animate-spin" />} Delete
              </button>
            </div>
          </div>
        </div>
      )}
      {viewingReport && typeof document !== "undefined" && createPortal(
        <div className="fixed inset-0 z-[100] h-[100dvh] w-screen flex items-stretch justify-center bg-slate-900/60 backdrop-blur-sm" role="dialog" aria-modal="true">
          <div className="bg-white text-slate-900 w-full h-[100dvh] overflow-hidden flex flex-col">
            <div className="flex items-center justify-between gap-3 p-4 sm:p-5 border-b border-slate-100 bg-slate-50">
              <div className="min-w-0">
                <h3 className="text-base sm:text-lg font-bold text-slate-900 break-words">Bureau report: {viewingReport.name}</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Bureau: <strong className="uppercase text-[#FF5A00]">{viewingReport.bureau}</strong> · {viewingReport.created_at?.seconds ? fmtDate(new Date(viewingReport.created_at.seconds * 1000).toISOString()) : "—"}
                </p>
              </div>
              <button
                onClick={() => setViewingReport(null)}
                aria-label="Close report"
                className="w-11 h-11 shrink-0 flex items-center justify-center rounded-full bg-slate-200 hover:bg-slate-300 text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 p-3 sm:p-6 overflow-y-auto bg-slate-50">
              {!viewingReport.raw_api_data ? (
                <p className="text-sm text-slate-600 bg-white border border-slate-200 rounded-2xl p-6 text-center">
                  This report has no stored bureau data, so the full details cannot be shown.
                  {viewingReport.credit_score != null ? ` Score on record: ${viewingReport.credit_score}.` : ""}
                </p>
              ) : (
              <CreditReportDashboard
                bureau={viewingReport.bureau}
                cibilData={viewingReport.raw_api_data}
                formData={{
                  firstName: viewingReport.name?.split(" ")[0] || "",
                  lastName: viewingReport.name?.split(" ").slice(1).join(" ") || "",
                  mobile: viewingReport.mobile,
                  pan: viewingReport.pan,
                  bureau: viewingReport.bureau,
                }}
              />
              )}
            </div>
          </div>
        </div>,
        document.body
      )}
      {isAdmin && selected.size > 0 && (
        <div className="sticky bottom-3 z-20 bg-[#2E2E2E] text-white rounded-2xl shadow-xl p-3 sm:p-4 space-y-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-bold">{selected.size} selected</span>
            <div className="flex flex-wrap gap-2">
              <button onClick={() => setSelected(new Set())} className="min-h-[44px] px-3 text-xs font-bold text-white/80 cursor-pointer">
                Clear
              </button>
              <button
                onClick={() => askDelete([...selected], `${selected.size} selected lead${selected.size > 1 ? "s" : ""}`)}
                className="min-h-[44px] px-4 inline-flex items-center gap-1.5 bg-red-500/90 hover:bg-red-500 text-xs font-bold rounded-xl cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" /> Delete
              </button>
              <button
                onClick={() => {
                  setPicking((v) => !v);
                  if (!pickedEmps.size) setPickedEmps(new Set(employees.map((e) => e.email.toLowerCase())));
                }}
                className="min-h-[44px] px-4 inline-flex items-center gap-1.5 bg-[#FF5A00] text-xs font-bold rounded-xl cursor-pointer"
              >
                <Users className="w-3.5 h-3.5" /> Assign…
              </button>
            </div>
          </div>
          {picking && (
            <div className="space-y-3 border-t border-white/15 pt-3">
              <div className="flex flex-wrap gap-2 max-h-40 overflow-y-auto">
                {employees.length === 0 && <span className="text-xs text-white/70">No active employees on the lead team. Add them in Lead team.</span>}
                {employees.map((e) => {
                  const key = e.email.toLowerCase();
                  const on = pickedEmps.has(key);
                  return (
                    <button
                      key={key}
                      onClick={() =>
                        setPickedEmps((prev) => {
                          const n = new Set(prev);
                          if (n.has(key)) n.delete(key);
                          else n.add(key);
                          return n;
                        })
                      }
                      aria-pressed={on}
                      className={`min-h-[44px] px-3.5 rounded-full text-xs font-semibold cursor-pointer border ${
                        on ? "bg-white text-[#2E2E2E] border-white" : "bg-transparent text-white/80 border-white/30"
                      }`}
                    >
                      {e.name}
                    </button>
                  );
                })}
              </div>
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <span className="text-xs text-white/70">
                  {pickedEmps.size
                    ? `${selected.size} leads → ${pickedEmps.size} employee${pickedEmps.size > 1 ? "s" : ""}, about ${Math.floor(selected.size / pickedEmps.size)}–${perEmployee} each`
                    : "Pick at least one employee"}
                </span>
                <button
                  onClick={assignEvenly}
                  disabled={bulkBusy || !pickedEmps.size}
                  className="min-h-[44px] px-4 inline-flex items-center justify-center gap-1.5 bg-emerald-500 disabled:opacity-50 text-xs font-bold rounded-xl cursor-pointer"
                >
                  {bulkBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />} Assign &amp; send WhatsApp
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}


// Employment type, what the customer needs, and remarks. Text saves when the field loses focus.
function LeadNotesEditor({ lead, disabled, onSave }: { lead: Lead; disabled: boolean; onSave: (body: object) => void }) {
  const [req, setReq] = useState(lead.customerRequirement || "");
  const [remarks, setRemarks] = useState(lead.remarks || "");
  useEffect(() => setReq(lead.customerRequirement || ""), [lead.customerRequirement]);
  useEffect(() => setRemarks(lead.remarks || ""), [lead.remarks]);
  const box = "w-full text-xs rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-slate-800 placeholder:text-slate-400";
  return (
    <div className="pt-2 space-y-2">
      <div className="flex gap-1.5" role="group" aria-label={`Employment type for ${lead.name}`}>
        {([["SALARIED", "Salaried"], ["SELF_EMPLOYED", "Self-employed"]] as const).map(([v, label]) => (
          <button
            key={v}
            type="button"
            disabled={disabled}
            aria-pressed={lead.employmentType === v}
            onClick={() => onSave({ employmentType: lead.employmentType === v ? null : v })}
            className={`min-h-[36px] px-3 text-xs font-bold rounded-full border cursor-pointer ${
              lead.employmentType === v ? "bg-[#2E2E2E] text-white border-[#2E2E2E]" : "bg-white text-slate-600 border-slate-200 hover:border-slate-300"
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      <input
        value={req}
        maxLength={500}
        disabled={disabled}
        onChange={(e) => setReq(e.target.value)}
        onBlur={() => req.trim() !== (lead.customerRequirement || "") && onSave({ customerRequirement: req })}
        placeholder="Customer requirement (e.g. ₹5L personal loan)"
        aria-label={`Customer requirement for ${lead.name}`}
        className={box}
      />
      <textarea
        value={remarks}
        maxLength={2000}
        rows={2}
        disabled={disabled}
        onChange={(e) => setRemarks(e.target.value)}
        onBlur={() => remarks.trim() !== (lead.remarks || "") && onSave({ remarks })}
        placeholder="Remarks"
        aria-label={`Remarks for ${lead.name}`}
        className={box}
      />
    </div>
  );
}
