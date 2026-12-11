"use client";

import React, { useState } from "react";
import { useAuth } from "@/lib/auth-context";
import {
  Search,
  Shield,
  User,
  Phone,
  CreditCard,
  Calendar,
  CheckCircle,
  AlertCircle,
  Loader2,
  FileText,
  RotateCcw,
} from "lucide-react";
import { CreditReportDashboard } from "./CreditReportDashboard";
import { parseBureauData } from "@/lib/bureauParsers";

// Loosely-shaped bureau response: IDSPay's payload differs per bureau, and CreditReportDashboard
// (which ultimately renders it) takes it untyped, so there is no real shape to type this against.
interface BureauPayload {
  credit_score?: number | string | null;
  personalInfo?: { score?: number | string | null; [key: string]: unknown };
  [key: string]: unknown;
}

interface BureauFormData {
  firstName: string;
  lastName: string;
  mobile: string;
  pan: string;
  gender: "Male" | "Female";
  bureau: string;
}

interface SavedReportSummary {
  id: string;
  mobile: string;
  pan: string;
  created_at?: { seconds?: number } | null;
}

interface SavedReportDetail {
  bureau: string;
  raw_api_data: BureauPayload | null;
}

// Same rule CreditReportDashboard uses to decide whether to show a real score or "N/A":
// a saved record with neither is not worth reusing — a fresh bureau pull might actually have one.
function hasUsableScore(bureau: string, raw: BureauPayload | null | undefined): boolean {
  if (!raw) return false;
  if (raw.credit_score) return true;
  try {
    return !!parseBureauData(bureau, raw)?.personalInfo?.score;
  } catch {
    return false;
  }
}

interface CibilFetchFormProps {
  onSuccess?: () => void;
  defaultBranch?: string;
}

export function CibilFetchForm({ onSuccess, defaultBranch }: CibilFetchFormProps) {
  const { user } = useAuth();

  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [mobile, setMobile] = useState("");
  const [pan, setPan] = useState("");
  const [dob, setDob] = useState("");
  const [gender, setGender] = useState<"Male" | "Female">("Male");
  const [bureauChoice, setBureauChoice] = useState<"auto" | "experian" | "crif">("auto");

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saveWarning, setSaveWarning] = useState<string | null>(null);
  const [reportResult, setReportResult] = useState<{
    bureau: string;
    raw_api_data: BureauPayload;
    formData: BureauFormData;
    fromExisting?: boolean;
  } | null>(null);

  const effectiveBranch = defaultBranch || user?.branch || "Online";
  const isAdmin = user?.role === "admin";

  const handleFetch = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSaveWarning(null);

    // Validation
    if (!firstName.trim() || !lastName.trim()) {
      setError("Please provide first and last name.");
      return;
    }

    const cleanMobile = mobile.trim().replace(/\D/g, "");
    if (cleanMobile.length !== 10) {
      setError("Please provide a valid 10-digit mobile number.");
      return;
    }

    // CRIF only needs name + mobile, so admins picking it don't need to supply a PAN.
    const crifOnly = isAdmin && bureauChoice === "crif";

    const cleanPan = pan.trim().toUpperCase();
    const panRegex = /^[A-Z]{5}[0-9]{4}[A-Z]{1}$/;
    if (!crifOnly && !panRegex.test(cleanPan)) {
      setError("Please enter a valid 10-character PAN number (e.g., ABCDE1234F).");
      return;
    }

    setLoading(true);

    try {
      // 1. DB-first: if this mobile already has a saved report, use it instead of burning a bureau hit.
      try {
        const existingRes = await fetch(`/api/reports?q=${encodeURIComponent(cleanMobile)}&pageSize=10`);
        const existingData = (await existingRes.json().catch(() => ({}))) as { reports?: SavedReportSummary[] };
        const matches = (existingData.reports || []).filter((r) => r.mobile === cleanMobile);
        if (matches.length > 0) {
          // Prefer a record for this exact PAN; otherwise the most recent one for the mobile.
          const best =
            matches.find((r) => String(r.pan || "").toUpperCase() === cleanPan) ||
            matches.sort((a, b) => (b.created_at?.seconds || 0) - (a.created_at?.seconds || 0))[0];

          const detailRes = await fetch(`/api/reports/${encodeURIComponent(best.id)}`);
          const detailData = (await detailRes.json().catch(() => ({}))) as { success?: boolean; report?: SavedReportDetail };
          if (
            detailRes.ok &&
            detailData.success &&
            detailData.report?.raw_api_data &&
            hasUsableScore(detailData.report.bureau, detailData.report.raw_api_data)
          ) {
            setReportResult({
              bureau: detailData.report.bureau,
              raw_api_data: detailData.report.raw_api_data,
              fromExisting: true,
              formData: {
                firstName,
                lastName,
                mobile: cleanMobile,
                pan: cleanPan,
                gender,
                bureau: detailData.report.bureau,
              },
            });
            if (onSuccess) onSuccess();
            setLoading(false);
            return;
          }
        }
      } catch (dbErr) {
        // DB lookup is best-effort; fall through to a fresh bureau pull if it fails.
        console.warn("DB-first report lookup failed:", dbErr);
      }

      // 2. Prepare bureau payload
      const bodyPayload = {
        first_name: firstName.trim(),
        last_name: lastName.trim(),
        mobile: cleanMobile,
        pan: cleanPan,
        dob: dob || undefined,
        gender: gender.toLowerCase(),
      };

      // 3. Call IDSPay API proxy. Admins may pin a single bureau; everyone else gets
      // Experian first with CRIF as an automatic fallback.
      const pull = async (b: string): Promise<BureauPayload> => {
        const apiRes = await fetch("/api/idspay", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ bureau: b, bodyPayload }),
        });
        const resData = (await apiRes.json().catch(() => ({}))) as { data?: BureauPayload; raw_api_data?: BureauPayload } & BureauPayload;
        if (!apiRes.ok && !resData.data && !resData.raw_api_data) {
          throw new Error("Bureau request failed");
        }
        return resData.data || resData;
      };

      let bureau = "experian";
      let bureauPayload: BureauPayload | undefined;
      if (isAdmin && bureauChoice !== "auto") {
        bureau = bureauChoice;
        try {
          bureauPayload = await pull(bureauChoice);
        } catch {
          throw new Error(
            `${bureauChoice === "experian" ? "Experian" : "CRIF"} report not found. Please verify the details or try the other bureau.`
          );
        }
      } else {
        try {
          bureauPayload = await pull("experian");
        } catch {
          bureau = "crif";
          try {
            bureauPayload = await pull("crif");
          } catch {
            throw new Error("CIBIL not found. Please verify the details or talk to the tech team.");
          }
        }
      }

      // 3. Save to database with attribution: WHO fetched the report
      const fullName = `${firstName.trim()} ${lastName.trim()}`;
      const saveRes = await fetch("/api/reports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: fullName,
          mobile: cleanMobile,
          pan: cleanPan,
          gender,
          dob: dob || undefined,
          bureau,
          credit_score: bureauPayload?.credit_score || bureauPayload?.personalInfo?.score || null,
          raw_api_data: bureauPayload,
          sourceOverride: user?.role === "admin" ? "dashboard_admin" : "dashboard_branch",
          fetchedByOverride: {
            type: user?.role === "admin" ? "admin" : "branch",
            name: user?.name || "Staff",
            email: user?.email || "staff@creditexpertindia.com",
            branch: effectiveBranch,
            role: user?.role || "branch",
            source: user?.role === "admin" ? "dashboard_admin" : "dashboard_branch",
          },
        }),
      });

      // The report is still shown if saving failed, but staff must know it is not in the history.
      const saveData = await saveRes.json().catch(() => ({}));
      if (!saveRes.ok || !saveData.success) {
        console.error("Report save failed:", saveData.error || saveRes.status);
        setSaveWarning("This report could not be saved, so it will not appear in report history. Please tell the tech team.");
      }

      // 4. Set state to display CreditReportDashboard. bureauPayload is always set by now: every
      // path above either assigned it or threw first.
      setReportResult({
        bureau,
        raw_api_data: bureauPayload!,
        formData: {
          firstName,
          lastName,
          mobile: cleanMobile,
          pan: cleanPan,
          gender,
          bureau,
        },
      });

      if (onSuccess) onSuccess();
    } catch (err: unknown) {
      console.error("Fetch report error:", err);
      const message = err instanceof Error ? err.message : "CIBIL not found. Please verify the details or talk to the tech team.";
      setError(message);
    } finally {
      setLoading(false);
    }
  };

  const resetForm = () => {
    setReportResult(null);
    setSaveWarning(null);
    setFirstName("");
    setLastName("");
    setMobile("");
    setPan("");
    setDob("");
    setBureauChoice("auto");
    setError(null);
  };

  if (reportResult) {
    return (
      <div className="space-y-6 animate-fadeIn">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white border border-slate-200/90 p-4 sm:p-5 rounded-2xl shadow-sm">
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="w-11 h-11 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-600 flex items-center justify-center shrink-0">
              <CheckCircle className="w-6 h-6" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900">
                Report Generated: {firstName} {lastName}
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                PAN: <span className="font-mono font-bold text-slate-800">{pan.trim() ? pan.toUpperCase() : "N/A"}</span> · Branch:{" "}
                <span className="text-[#FF5A00] font-bold">{effectiveBranch}</span> · Bureau:{" "}
                <span className="uppercase text-brand-600 font-bold">{reportResult.bureau}</span>
                {reportResult.fromExisting && (
                  <>
                    {" "}
                    · <span className="text-emerald-600 font-bold">Loaded from existing record (no new bureau pull)</span>
                  </>
                )}
              </p>
            </div>
          </div>

          <button
            onClick={resetForm}
            className="w-full sm:w-auto justify-center min-h-[44px] px-4 py-2.5 bg-[#FF5A00] hover:bg-brand-600 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-md shadow-[#FF5A00]/20 transition-all cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" /> Fetch Another Applicant
          </button>
        </div>

        {saveWarning && (
          <div role="alert" className="flex items-start gap-2.5 bg-amber-50 border border-amber-200 text-amber-800 p-4 rounded-2xl text-xs font-semibold">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <p>{saveWarning}</p>
          </div>
        )}

        {/* Interactive Bureau Dashboard */}
        <div className="bg-white rounded-3xl p-3 sm:p-8 shadow-xl overflow-hidden border border-slate-200 text-slate-900">
          <CreditReportDashboard
            bureau={reportResult.bureau}
            cibilData={reportResult.raw_api_data}
            formData={reportResult.formData}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      {/* Header Info Banner matching website */}
      <div className="bg-white border border-slate-200/90 p-4 sm:p-6 rounded-3xl shadow-sm flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div className="flex items-center gap-4 min-w-0">
          <div className="w-13 h-13 rounded-2xl bg-brand-50 border border-brand-100 text-[#FF5A00] flex items-center justify-center shrink-0 shadow-xs">
            <Search className="w-6 h-6" />
          </div>
          <div>
            <h2 className="text-xl font-bold text-slate-900">Instant Credit Bureau Pull</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Live credit report pull. Results auto-attributed to{" "}
              <strong className="text-[#FF5A00] font-semibold">{effectiveBranch}</strong> branch.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 max-w-full px-3.5 py-1.5 rounded-full bg-slate-50 border border-slate-200 text-xs shadow-2xs">
          <Shield className="w-3.5 h-3.5 text-emerald-600" />
          <span className="text-slate-500 font-medium">Attribution:</span>
          <span className="text-slate-900 font-bold break-words">{user?.name} ({effectiveBranch})</span>
        </div>
      </div>

      {error && (
        <div className="p-4 rounded-2xl bg-red-50 border border-red-200 text-red-700 text-xs flex items-start gap-3 animate-fadeIn">
          <AlertCircle className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <span className="font-bold">Fetch Error:</span>
            <p>{error}</p>
          </div>
        </div>
      )}

      {/* Main Form */}
      <form onSubmit={handleFetch} className="bg-white border border-slate-200/90 rounded-3xl p-4 sm:p-8 space-y-6 shadow-xl shadow-slate-900/5">
        {/* Section 2: Personal Identification */}
        <div className="space-y-3.5">
          <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider">
            Applicant Identification
          </label>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">First Name *</label>
              <div className="relative">
                <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  required
                  value={firstName}
                  onChange={(e) => setFirstName(e.target.value)}
                  placeholder="e.g. Rahul"
                  className="w-full bg-slate-50/70 border border-slate-200 rounded-xl pl-10 pr-3.5 py-3 min-h-[44px] text-base sm:text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:bg-white focus:border-[#FF5A00] focus:ring-2 focus:ring-[#FF5A00]/20 transition-all font-medium"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Last Name *</label>
              <div className="relative">
                <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  required
                  value={lastName}
                  onChange={(e) => setLastName(e.target.value)}
                  placeholder="e.g. Sharma"
                  className="w-full bg-slate-50/70 border border-slate-200 rounded-xl pl-10 pr-3.5 py-3 min-h-[44px] text-base sm:text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:bg-white focus:border-[#FF5A00] focus:ring-2 focus:ring-[#FF5A00]/20 transition-all font-medium"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Mobile Number *</label>
              <div className="relative">
                <Phone className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="tel"
                  required
                  maxLength={10}
                  value={mobile}
                  onChange={(e) => setMobile(e.target.value.replace(/\D/g, ""))}
                  placeholder="9876543210"
                  className="w-full bg-slate-50/70 border border-slate-200 rounded-xl pl-10 pr-3.5 py-3 min-h-[44px] text-base sm:text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:bg-white focus:border-[#FF5A00] focus:ring-2 focus:ring-[#FF5A00]/20 transition-all font-mono font-medium"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                PAN Number {isAdmin && bureauChoice === "crif" ? "(not needed for CRIF)" : "*"}
              </label>
              <div className="relative">
                <CreditCard className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  required={!(isAdmin && bureauChoice === "crif")}
                  maxLength={10}
                  value={pan}
                  onChange={(e) => setPan(e.target.value.toUpperCase())}
                  placeholder="ABCDE1234F"
                  className="w-full bg-slate-50/70 border border-slate-200 rounded-xl pl-10 pr-3.5 py-3 min-h-[44px] text-base sm:text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:bg-white focus:border-[#FF5A00] focus:ring-2 focus:ring-[#FF5A00]/20 transition-all font-mono uppercase font-bold"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Date of Birth</label>
              <div className="relative">
                <Calendar className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="date"
                  value={dob}
                  onChange={(e) => setDob(e.target.value)}
                  className="w-full bg-slate-50/70 border border-slate-200 rounded-xl pl-10 pr-3.5 py-3 min-h-[44px] text-base sm:text-xs text-slate-900 focus:outline-none focus:bg-white focus:border-[#FF5A00] focus:ring-2 focus:ring-[#FF5A00]/20 transition-all font-medium"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Gender</label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setGender("Male")}
                  className={`py-3 min-h-[44px] rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                    gender === "Male"
                      ? "bg-[#FF5A00] text-white border-[#FF5A00] shadow-sm"
                      : "bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100"
                  }`}
                >
                  Male
                </button>
                <button
                  type="button"
                  onClick={() => setGender("Female")}
                  className={`py-3 min-h-[44px] rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                    gender === "Female"
                      ? "bg-[#FF5A00] text-white border-[#FF5A00] shadow-sm"
                      : "bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100"
                  }`}
                >
                  Female
                </button>
              </div>
            </div>
          </div>

          {isAdmin && (
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Bureau</label>
              <div className="grid grid-cols-3 gap-2">
                {([
                  { key: "auto", label: "Auto (Experian → CRIF)" },
                  { key: "experian", label: "Experian only" },
                  { key: "crif", label: "CRIF only" },
                ] as const).map((opt) => (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => setBureauChoice(opt.key)}
                    className={`py-3 min-h-[44px] px-2 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                      bureauChoice === opt.key
                        ? "bg-[#FF5A00] text-white border-[#FF5A00] shadow-sm"
                        : "bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <p className="text-[11px] text-slate-400 mt-1">
                Admin-only: pin a single bureau instead of the default Experian-first fallback.
              </p>
            </div>
          )}
        </div>

        {/* Action Button matching website */}
        <div className="pt-4 border-t border-slate-100 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-4">
          <div className="text-xs text-slate-500">
            Queries the official bureau API and persists the report with full attribution.
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full sm:w-auto justify-center min-h-[48px] px-7 py-3.5 rounded-xl bg-[#FF5A00] hover:bg-brand-600 text-white text-xs font-bold flex items-center gap-2 shadow-lg shadow-[#FF5A00]/25 transition-all cursor-pointer shrink-0"
          >
            {loading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Querying Bureau...
              </>
            ) : (
              <>
                <FileText className="w-4 h-4" />
                Fetch Bureau Report
              </>
            )}
          </button>
        </div>
      </form>
    </div>
  );
}
