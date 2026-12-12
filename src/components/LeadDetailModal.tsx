"use client";

import { createPortal } from "react-dom";
import { useEffect, useRef, useState } from "react";
import {
  Banknote,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  FileText,
  Flame,
  Loader2,
  Mail,
  MessageCircle,
  MessageSquareText,
  MoreHorizontal,
  Phone,
  Trash2,
  User,
  X,
} from "lucide-react";
import type { Lead, LeadStatus } from "@/lib/leads";
import { junkReasons, QUALIFICATION_REASON_LABEL } from "@/lib/leadQualification";
import { isStale, leadScore } from "@/lib/leadScore";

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
const STATUSES = Object.keys(STATUS_LABEL) as LeadStatus[];

// Pill color per status, reusing the brand/emerald/red palette already used across the Leads panel.
const STATUS_STYLE: Record<LeadStatus, string> = {
  NEW: "bg-brand-50 text-brand-700 border-brand-200",
  CONTACTED: "bg-sky-50 text-sky-700 border-sky-200",
  FOLLOW_UP: "bg-amber-50 text-amber-700 border-amber-200",
  CONVERTED: "bg-emerald-50 text-emerald-700 border-emerald-200",
  NOT_INTERESTED: "bg-slate-100 text-slate-600 border-slate-200",
  NOT_ELIGIBLE: "bg-red-50 text-red-600 border-red-200",
  BUSY: "bg-violet-50 text-violet-700 border-violet-200",
  RINGING: "bg-amber-50 text-amber-700 border-amber-200",
  JUNK: "bg-slate-200 text-slate-700 border-slate-300",
};

// A few muted tints so avatars aren't all one color; picked by a stable hash of the name.
const AVATAR_STYLE = [
  "bg-brand-50 text-brand-700",
  "bg-violet-50 text-violet-700",
  "bg-sky-50 text-sky-700",
  "bg-emerald-50 text-emerald-700",
  "bg-amber-50 text-amber-700",
  "bg-rose-50 text-rose-700",
];

const fmtDate = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—";
const rupees = (n: number | null) => (n == null ? "—" : `₹${n.toLocaleString("en-IN")}`);

function fmtDuration(ms: number) {
  const totalSec = Math.max(0, Math.round(ms / 1000));
  if (totalSec < 60) return `${totalSec}s`;
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return sec ? `${min}m ${sec}s` : `${min}m`;
}

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] || "") + (parts[1]?.[0] || "")).toUpperCase() || "?";
}

function avatarStyle(name: string) {
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  return AVATAR_STYLE[hash % AVATAR_STYLE.length];
}

// `datetime-local` wants "YYYY-MM-DDTHH:mm" in local time, not UTC.
function toLocalInputValue(iso: string | null) {
  if (!iso) return "";
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function LeadDetailModal({
  lead,
  isAdmin,
  now,
  busy,
  onClose,
  onPrev,
  onNext,
  onPatch,
  onDelete,
  onOpenReport,
  openingReportId,
}: {
  lead: Lead;
  isAdmin: boolean;
  now: number;
  busy: boolean;
  onClose: () => void;
  onPrev: (() => void) | null;
  onNext: (() => void) | null;
  onPatch: (body: object) => void;
  onDelete: () => void;
  onOpenReport?: (reportId: string) => void;
  openingReportId?: string | null;
}) {
  const [showMore, setShowMore] = useState(false);
  const [remarkDraft, setRemarkDraft] = useState("");
  const [salaryDraft, setSalaryDraft] = useState(lead.employeeNetSalary != null ? String(lead.employeeNetSalary) : "");
  const [followUpDraft, setFollowUpDraft] = useState(toLocalInputValue(lead.followUpAt));
  const [justSaved, setJustSaved] = useState(false);
  const moreRef = useRef<HTMLDivElement>(null);

  useEffect(() => setRemarkDraft(""), [lead.id]);
  useEffect(() => setSalaryDraft(lead.employeeNetSalary != null ? String(lead.employeeNetSalary) : ""), [lead.id, lead.employeeNetSalary]);
  useEffect(() => setFollowUpDraft(toLocalInputValue(lead.followUpAt)), [lead.id, lead.followUpAt]);
  useEffect(() => setShowMore(false), [lead.id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowLeft" && onPrev) onPrev();
      if (e.key === "ArrowRight" && onNext) onNext();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, onPrev, onNext]);

  // Close the "More" menu on an outside click, not only via the backdrop.
  useEffect(() => {
    if (!showMore) return;
    const onClick = (e: MouseEvent) => {
      if (moreRef.current && !moreRef.current.contains(e.target as Node)) setShowMore(false);
    };
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, [showMore]);

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  if (typeof document === "undefined") return null;

  const digits = lead.phone.replace(/\D/g, "").slice(-10);
  const score = leadScore(lead, now);
  const tier = score?.tier;

  const saveRemark = () => {
    if (!remarkDraft.trim()) return;
    onPatch({ remarks: remarkDraft.trim() });
    setRemarkDraft("");
    setJustSaved(true);
    setTimeout(() => setJustSaved(false), 1800);
  };

  const saveSalary = () => {
    const trimmed = salaryDraft.trim();
    const n = trimmed === "" ? null : Math.max(0, Math.trunc(Number(trimmed)));
    if (n === lead.employeeNetSalary) return;
    if (trimmed !== "" && !Number.isFinite(n)) return;
    onPatch({ employeeNetSalary: n });
  };

  const saveFollowUp = (value: string) => {
    setFollowUpDraft(value);
    if (!value) {
      if (lead.followUpAt !== null) onPatch({ followUpAt: null });
      return;
    }
    // The browser fires onChange on every keystroke while the segments are still being filled in
    // (e.g. only the date typed, time still "--:--"), which is not a valid date yet.
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return;
    const iso = d.toISOString();
    if (iso === lead.followUpAt) return;
    onPatch({ followUpAt: iso });
  };

  // One attributed, chronological feed: every logged update (status/remark/salary/follow-up, each
  // naming who made it) plus the customer's own form activity and credit-report pulls.
  const timeline = [
    ...lead.updateLog.map((u) => ({
      at: u.at,
      icon: MessageSquareText,
      iconClass: "bg-sky-50 text-sky-600",
      title: u.message,
      detail: u.byName ? `${u.byName} · ${u.byEmail}` : u.byEmail,
    })),
    ...lead.activity.map((a) => ({
      at: a.at,
      icon: a.type === "credit_report" ? FileText : User,
      iconClass: a.type === "credit_report" ? "bg-violet-50 text-violet-600" : "bg-emerald-50 text-emerald-600",
      title: a.label,
      detail: `Customer · ${a.source}`,
    })),
  ].sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());

  return createPortal(
    <div
      className={`fixed right-0 bottom-0 top-[64px] sm:top-[72px] left-0 ${isAdmin ? "lg:left-60" : ""} z-[100] flex items-stretch justify-center bg-slate-900/60 backdrop-blur-sm`}
      role="dialog"
      aria-modal="true"
      aria-label={`Lead: ${lead.name}`}
      onClick={onClose}
    >
      <div
        className="bg-slate-50 text-slate-900 w-full h-full flex flex-col animate-fadeIn"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="shrink-0 bg-white border-b border-slate-200 px-3 sm:px-6 py-3 sm:py-4">
          {/* Breadcrumb */}
          <div className="flex items-center gap-1.5 text-xs text-slate-500 mb-2">
            <button onClick={onClose} className="font-semibold text-slate-500 hover:text-brand-600 cursor-pointer">
              {isAdmin ? "Leads" : "My Leads"}
            </button>
            <ChevronRight className="w-3 h-3 shrink-0" />
            <span className="font-semibold text-[#2E2E2E] truncate">{lead.name}</span>
          </div>

          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
              <span className={`w-10 h-10 sm:w-11 sm:h-11 shrink-0 rounded-full font-bold flex items-center justify-center text-sm ${avatarStyle(lead.name)}`}>
                {initials(lead.name)}
              </span>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <h2 className="text-sm sm:text-lg font-bold text-[#2E2E2E] break-words">{lead.name}</h2>
                  <span className="hidden sm:inline-flex text-[10px] font-bold uppercase tracking-wide bg-slate-100 text-slate-600 rounded-full px-2 py-0.5">
                    #{lead.id.slice(-6)}
                  </span>
                  {tier === "hot" && (
                    <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide bg-orange-100 text-orange-700 rounded-full px-2 py-0.5">
                      <Flame className="w-3 h-3" /> Hot
                    </span>
                  )}
                  {isStale(lead, now) && (
                    <span className="hidden sm:inline text-[10px] font-bold uppercase tracking-wide bg-red-50 text-red-600 rounded-full px-2 py-0.5">Untouched 24h+</span>
                  )}
                </div>
                <p className="text-[11px] sm:text-xs text-slate-500 mt-0.5 truncate">
                  <span className="sm:hidden">{fmtDate(lead.createdAt)}</span>
                  <span className="hidden sm:inline">Created: {fmtDate(lead.createdAt)} &nbsp;|&nbsp; Source: {lead.source || "—"}</span>
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              <div className="hidden sm:flex items-center rounded-xl border border-slate-200 overflow-hidden">
                <button
                  onClick={() => onPrev?.()}
                  disabled={!onPrev}
                  aria-label="Previous lead"
                  title="Previous lead (←)"
                  className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center text-slate-600 hover:bg-slate-100 disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <span className="w-px h-5 bg-slate-200" />
                <button
                  onClick={() => onNext?.()}
                  disabled={!onNext}
                  aria-label="Next lead"
                  title="Next lead (→)"
                  className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center text-slate-600 hover:bg-slate-100 disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
              <button
                onClick={onClose}
                aria-label="Close"
                className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl border border-slate-200 text-slate-500 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Status + mobile prev/next */}
          <div className="flex items-center gap-2 mt-3">
            <select
              value={lead.status}
              disabled={busy}
              onChange={(e) => onPatch({ status: e.target.value })}
              className={`flex-1 sm:flex-none min-h-[40px] text-xs font-bold rounded-full border pl-3 pr-7 cursor-pointer focus:outline-none focus:ring-2 focus:ring-brand-500/20 ${STATUS_STYLE[lead.status]}`}
              aria-label="Lead status"
            >
              {STATUSES.map((s) => (
                <option key={s} value={s}>
                  {STATUS_LABEL[s]}
                </option>
              ))}
            </select>
            <div className="flex sm:hidden items-center rounded-xl border border-slate-200 overflow-hidden shrink-0">
              <button
                onClick={() => onPrev?.()}
                disabled={!onPrev}
                aria-label="Previous lead"
                className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center text-slate-600 active:bg-slate-100 disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="w-px h-5 bg-slate-200" />
              <button
                onClick={() => onNext?.()}
                disabled={!onNext}
                aria-label="Next lead"
                className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center text-slate-600 active:bg-slate-100 disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Action row */}
          <div className="flex flex-wrap items-center gap-2 mt-3">
            {digits && (
              <a
                href={`tel:+91${digits}`}
                className="flex-1 basis-[calc(50%-0.25rem)] sm:basis-auto sm:flex-none min-h-[40px] px-4 inline-flex items-center justify-center gap-2 bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 text-white text-xs font-bold rounded-xl cursor-pointer transition-colors"
              >
                <Phone className="w-3.5 h-3.5" /> Call
              </a>
            )}
            {digits && (
              <a
                href={`https://wa.me/91${digits}`}
                target="_blank"
                rel="noreferrer"
                className="flex-1 basis-[calc(50%-0.25rem)] sm:basis-auto sm:flex-none min-h-[40px] px-4 inline-flex items-center justify-center gap-2 bg-white border border-emerald-200 text-emerald-700 hover:bg-emerald-50 text-xs font-bold rounded-xl cursor-pointer transition-colors"
              >
                <MessageCircle className="w-3.5 h-3.5" /> WhatsApp
              </a>
            )}
            {digits && (
              <a
                href={`sms:+91${digits}`}
                className="flex-1 basis-[calc(50%-0.25rem)] sm:basis-auto sm:flex-none min-h-[40px] px-4 inline-flex items-center justify-center gap-2 bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 text-xs font-bold rounded-xl cursor-pointer transition-colors"
              >
                <MessageSquareText className="w-3.5 h-3.5" /> Send SMS
              </a>
            )}
            {lead.assignedToEmail && (
              <button
                onClick={() => onPatch({ resendWelcome: true })}
                disabled={busy}
                className="flex-1 basis-[calc(50%-0.25rem)] sm:basis-auto sm:flex-none min-h-[40px] px-4 inline-flex items-center justify-center gap-2 bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 text-xs font-bold rounded-xl cursor-pointer disabled:opacity-60 transition-colors"
              >
                <Mail className="w-3.5 h-3.5" /> Resend welcome
              </button>
            )}
            <div className="relative sm:ml-auto" ref={moreRef}>
              <button
                onClick={() => setShowMore((v) => !v)}
                aria-expanded={showMore}
                className="min-h-[40px] w-[40px] sm:w-auto sm:px-4 inline-flex items-center justify-center gap-2 bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 text-xs font-bold rounded-xl cursor-pointer transition-colors"
              >
                <MoreHorizontal className="w-3.5 h-3.5" /> <span className="hidden sm:inline">More</span>
              </button>
              {showMore && (
                <div className="absolute right-0 top-full mt-1 w-44 bg-white border border-slate-200 rounded-xl shadow-lg overflow-hidden z-10">
                  {isAdmin ? (
                    <button
                      onClick={() => {
                        setShowMore(false);
                        onDelete();
                      }}
                      className="w-full text-left px-3 py-2.5 text-xs font-bold text-red-600 hover:bg-red-50 inline-flex items-center gap-2 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" /> Delete lead
                    </button>
                  ) : (
                    <p className="px-3 py-2.5 text-[11px] text-slate-400">No actions available</p>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-3 sm:p-6 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <div className="grid grid-cols-1 lg:grid-cols-[280px_1fr_300px] gap-4 items-start">
            {/* Update lead: first on mobile for quick access, last column on desktop */}
            <div className="order-1 lg:order-3 bg-white border border-slate-200/90 rounded-2xl p-4 space-y-4 lg:sticky lg:top-6">
              <h3 className="text-sm font-bold text-[#2E2E2E]">Update lead</h3>

              <div>
                <label className="block text-[11px] font-bold text-slate-500 mb-1">Lead status</label>
                <select
                  value={lead.status}
                  disabled={busy}
                  onChange={(e) => onPatch({ status: e.target.value })}
                  className="w-full min-h-[44px] bg-slate-50 border border-slate-200 rounded-xl px-3 text-sm font-medium text-slate-900 focus:outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20"
                >
                  {STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {STATUS_LABEL[s]}
                    </option>
                  ))}
                </select>
              </div>

              {lead.status === "FOLLOW_UP" && (
                <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 space-y-1.5">
                  <label className="flex items-center gap-1.5 text-[11px] font-bold text-amber-800">
                    <Clock className="w-3.5 h-3.5" /> Follow up at
                  </label>
                  <input
                    type="datetime-local"
                    value={followUpDraft}
                    disabled={busy}
                    onChange={(e) => saveFollowUp(e.target.value)}
                    className="w-full min-h-[40px] bg-white border border-amber-200 rounded-lg px-2.5 text-sm font-medium text-slate-900 focus:outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20"
                  />
                  {lead.followUpAt && <p className="text-[11px] text-amber-700">You&rsquo;ll get a reminder here when it&rsquo;s due.</p>}
                </div>
              )}

              <div className="flex gap-1.5" role="group" aria-label="Employment type">
                {([["SALARIED", "Salaried"], ["SELF_EMPLOYED", "Self-employed"]] as const).map(([v, label]) => (
                  <button
                    key={v}
                    type="button"
                    disabled={busy}
                    aria-pressed={lead.employmentType === v}
                    onClick={() => onPatch({ employmentType: lead.employmentType === v ? null : v })}
                    className={`flex-1 min-h-[36px] px-2 text-xs font-bold rounded-full border cursor-pointer transition-colors ${
                      lead.employmentType === v ? "bg-[#2E2E2E] text-white border-[#2E2E2E]" : "bg-white text-slate-600 border-slate-200 hover:border-slate-300"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div>
                <label className="flex items-center gap-1.5 text-[11px] font-bold text-slate-500 mb-1">
                  <Banknote className="w-3.5 h-3.5" /> Verified salary (you confirm)
                </label>
                <input
                  type="number"
                  min={0}
                  inputMode="numeric"
                  value={salaryDraft}
                  disabled={busy}
                  onChange={(e) => setSalaryDraft(e.target.value)}
                  onBlur={saveSalary}
                  placeholder={lead.netSalary != null ? `Customer said ${rupees(lead.netSalary)}` : "e.g. 45000"}
                  className="w-full text-sm rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-500 mb-1">Add remark / update</label>
                <textarea
                  value={remarkDraft}
                  maxLength={2000}
                  rows={3}
                  disabled={busy}
                  onChange={(e) => setRemarkDraft(e.target.value)}
                  placeholder="Write latest update, customer response, or next action…"
                  className="w-full text-sm rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20"
                />
                <p className="text-[10px] text-slate-400 text-right mt-0.5">{remarkDraft.length}/2000</p>
              </div>

              <button
                onClick={saveRemark}
                disabled={busy || !remarkDraft.trim()}
                className={`w-full min-h-[44px] inline-flex items-center justify-center gap-2 text-sm font-bold rounded-xl cursor-pointer transition-colors disabled:cursor-not-allowed ${
                  justSaved ? "bg-emerald-600 text-white" : "bg-brand-600 hover:bg-brand-700 disabled:opacity-50 text-white"
                }`}
              >
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : justSaved ? <Check className="w-4 h-4" /> : <Clock className="w-4 h-4" />}
                {justSaved ? "Saved" : "Save update"}
              </button>
            </div>

            {/* Customer info + requirement + reports */}
            <div className="order-2 lg:order-1 space-y-4">
              <div className="bg-white border border-slate-200/90 rounded-2xl p-4 space-y-3">
                <h3 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-slate-500">
                  <User className="w-3.5 h-3.5" /> Customer information
                </h3>
                <dl className="space-y-2 text-sm">
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-slate-500">Mobile</dt>
                    <dd className="font-semibold text-[#2E2E2E]">{lead.phone}</dd>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-slate-500">Employment</dt>
                    <dd className="font-semibold text-[#2E2E2E]">{lead.employmentType === "SALARIED" ? "Salaried" : lead.employmentType === "SELF_EMPLOYED" ? "Self-employed" : "—"}</dd>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-slate-500">City</dt>
                    <dd className="font-semibold text-[#2E2E2E]">{lead.city || "—"}</dd>
                  </div>
                  {lead.pagePath && (
                    <div className="flex items-center justify-between gap-2">
                      <dt className="text-slate-500">Came from</dt>
                      <dd className="font-semibold text-[#2E2E2E] text-right truncate max-w-[60%]" title={lead.pagePath}>
                        {lead.pagePath}
                      </dd>
                    </div>
                  )}
                </dl>
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-sm">
                    <span className="text-slate-500">Customer entered</span>
                    <span className="font-semibold text-[#2E2E2E]">{rupees(lead.netSalary)}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-sm">
                    <span className="text-slate-500">You verified</span>
                    <span className={`font-bold ${lead.employeeNetSalary != null ? "text-emerald-700" : "text-slate-400"}`}>
                      {lead.employeeNetSalary != null ? rupees(lead.employeeNetSalary) : "Not verified"}
                    </span>
                  </div>
                  {lead.netSalary != null && lead.employeeNetSalary != null && lead.netSalary !== lead.employeeNetSalary && (
                    <p className="text-[11px] text-amber-700 font-semibold">⚠ Differs from what the customer entered</p>
                  )}
                </div>
              </div>

              {(lead.cibilScore != null || lead.totalOutstanding != null || lead.status === "JUNK") && (
                <div className="bg-white border border-slate-200/90 rounded-2xl p-4 space-y-3">
                  <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">Credit check (auto-CRIF)</h3>
                  <dl className="space-y-2 text-sm">
                    <div className="flex items-center justify-between gap-2">
                      <dt className="text-slate-500">CIBIL score</dt>
                      <dd className="font-semibold text-[#2E2E2E]">{lead.cibilScore ?? "—"}</dd>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <dt className="text-slate-500">Total outstanding</dt>
                      <dd className="font-semibold text-[#2E2E2E]">{lead.totalOutstanding != null ? rupees(lead.totalOutstanding) : "—"}</dd>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <dt className="text-slate-500">Overdue amount</dt>
                      <dd className={`font-semibold ${lead.overdueAmount ? "text-red-600" : "text-[#2E2E2E]"}`}>{lead.overdueAmount != null ? rupees(lead.overdueAmount) : "—"}</dd>
                    </div>
                  </dl>
                  {lead.status === "JUNK" && lead.qualificationReason && (
                    <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
                      <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500 mb-1">Why it&apos;s junk</p>
                      <ul className="space-y-1">
                        {junkReasons(lead).map((r) => (
                          <li key={r} className="text-xs text-slate-700 flex items-start gap-1.5">
                            <span className="text-red-500 leading-[1.1]">•</span> {QUALIFICATION_REASON_LABEL[r] || r}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}

              <div className="bg-white border border-slate-200/90 rounded-2xl p-4 space-y-3">
                <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">Requirement</h3>
                <dl className="space-y-2 text-sm">
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-slate-500">Enquiry</dt>
                    <dd className="font-semibold text-[#2E2E2E] text-right">{lead.requirement || "—"}</dd>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-slate-500">Ongoing EMI</dt>
                    <dd className="font-semibold text-[#2E2E2E]">{rupees(lead.ongoingEmi)}</dd>
                  </div>
                  {lead.loanAmount != null && (
                    <div className="flex items-center justify-between gap-2">
                      <dt className="text-slate-500">Loan amount wanted</dt>
                      <dd className="font-semibold text-[#2E2E2E]">{rupees(lead.loanAmount)}</dd>
                    </div>
                  )}
                  {lead.assignedToName && (
                    <div className="flex items-center justify-between gap-2">
                      <dt className="text-slate-500">Assigned to</dt>
                      <dd className="font-semibold text-[#2E2E2E] text-right">{lead.assignedToName}</dd>
                    </div>
                  )}
                </dl>
                {lead.customerRequirement && (
                  <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
                    <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500 mb-1">Requirement note</p>
                    <p className="text-xs text-slate-700 break-words">{lead.customerRequirement}</p>
                  </div>
                )}
              </div>

              {lead.reports.length > 0 && (
                <div className="bg-white border border-slate-200/90 rounded-2xl p-4 space-y-2">
                  <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">CIBIL reports</h3>
                  {lead.reports.slice(0, 3).map((r) => (
                    <button
                      key={r.id}
                      onClick={() => onOpenReport?.(r.id)}
                      disabled={!onOpenReport || openingReportId === r.id}
                      className="w-full flex items-center justify-between gap-2 text-xs bg-[#FF5A00]/10 hover:bg-[#FF5A00]/20 rounded-xl px-3 py-2 cursor-pointer disabled:opacity-60"
                    >
                      <span className="text-slate-700 font-semibold truncate flex items-center gap-1.5">
                        {openingReportId === r.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileText className="w-3.5 h-3.5" />}
                        {r.bureau?.toUpperCase()} · {fmtDate(r.createdAt)}
                      </span>
                      <span className="font-bold text-[#2E2E2E] shrink-0">{r.creditScore ?? "—"} · View</span>
                    </button>
                  ))}
                  {lead.reports.length > 3 && <span className="text-[11px] text-slate-500">+{lead.reports.length - 3} more</span>}
                </div>
              )}

              {lead.sessionActivity && (lead.sessionActivity.pages?.length > 0 || lead.sessionActivity.clicks?.length > 0) && (() => {
                const { pages, clicks, referrer } = lead.sessionActivity;
                const sessionStart = pages[0]?.enteredAt ?? clicks[0]?.at ?? 0;
                const totalMs = pages.reduce((sum, p) => sum + Math.max(0, p.leftAt - p.enteredAt), 0);
                const shownPages = pages.slice(-8);
                const hiddenPages = pages.length - shownPages.length;
                const shownClicks = clicks.slice(-10);
                const hiddenClicks = clicks.length - shownClicks.length;
                return (
                  <div className="bg-white border border-slate-200/90 rounded-2xl p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-slate-500">
                        <Clock className="w-3.5 h-3.5" /> Browsing session
                      </h3>
                      <span className="text-[11px] text-slate-500 shrink-0">
                        {pages.length} page{pages.length === 1 ? "" : "s"} · {fmtDuration(totalMs)}
                        {clicks.length > 0 ? ` · ${clicks.length} click${clicks.length === 1 ? "" : "s"}` : ""}
                      </span>
                    </div>
                    {referrer && (
                      <p className="text-xs text-slate-600">
                        Arrived via <span className="font-semibold text-[#2E2E2E] break-all">{referrer}</span>
                      </p>
                    )}
                    {shownPages.length > 0 && (
                      <ol className="space-y-2">
                        {shownPages.map((p, i) => (
                          <li key={i} className="flex items-start gap-2.5">
                            <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-slate-100 text-[9px] font-bold text-slate-500">
                              {hiddenPages + i + 1}
                            </span>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center justify-between gap-2">
                                <span className="truncate text-xs font-medium text-slate-700" title={p.path}>
                                  {p.path}
                                </span>
                                <span className="shrink-0 text-[11px] text-slate-500">{fmtDuration(p.leftAt - p.enteredAt)}</span>
                              </div>
                              <div className="mt-1 flex items-center gap-1.5">
                                <div className="h-1 flex-1 rounded-full bg-slate-100">
                                  <div
                                    className="h-1 rounded-full bg-[#FF5A00]/60"
                                    style={{ width: `${Math.min(100, Math.max(0, p.maxScrollPct))}%` }}
                                  />
                                </div>
                                <span className="shrink-0 text-[10px] text-slate-400">{p.maxScrollPct}% scrolled</span>
                              </div>
                            </div>
                          </li>
                        ))}
                      </ol>
                    )}
                    {hiddenPages > 0 && <p className="text-[11px] text-slate-500">+{hiddenPages} more pages</p>}
                    {shownClicks.length > 0 && (
                      <div className="space-y-1.5 border-t border-slate-100 pt-3">
                        <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">Clicked, in order</p>
                        <ol className="space-y-1.5">
                          {shownClicks.map((c, i) => (
                            <li key={i} className="flex items-center gap-2 text-xs text-slate-700">
                              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#FF5A00]/50" />
                              <span className="truncate" title={c.label || c.path}>
                                {c.label || c.path}
                              </span>
                              <span className="ml-auto shrink-0 text-[10px] text-slate-400">+{fmtDuration(c.at - sessionStart)}</span>
                            </li>
                          ))}
                        </ol>
                        {hiddenClicks > 0 && <p className="text-[11px] text-slate-500">+{hiddenClicks} more clicks</p>}
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>

            {/* Updates & Activity: the only tab — an attributed, chronological feed */}
            <div className="order-3 lg:order-2 bg-white border border-slate-200/90 rounded-2xl overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200">
                <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">Updates &amp; Activity</h3>
              </div>
              <div className="p-4">
                <ul className="space-y-4">
                  {timeline.length === 0 && <p className="text-sm text-slate-500 text-center py-6">No activity recorded yet.</p>}
                  {timeline.map((item, i) => {
                    const Icon = item.icon;
                    return (
                      <li key={i} className="flex gap-3">
                        <span className={`w-8 h-8 shrink-0 rounded-full flex items-center justify-center ${item.iconClass}`}>
                          <Icon className="w-4 h-4" />
                        </span>
                        <div className="min-w-0 flex-1 pb-4 border-b border-slate-100 last:border-0 last:pb-0">
                          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-0.5 sm:gap-2">
                            <p className="text-sm font-bold text-[#2E2E2E] break-words">{item.title}</p>
                            <span className="text-[11px] text-slate-400 shrink-0">{fmtDate(item.at)}</span>
                          </div>
                          <p className="text-xs text-slate-500 mt-0.5 break-words">{item.detail}</p>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
