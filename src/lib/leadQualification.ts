import type { Lead } from "@/lib/leads";

// Why a junk lead failed the website's auto-CRIF gate (lib/crifLead.ts in the website repo).
// Kept out of lib/leads.ts, which pulls in server-only code (Node's dns/net via
// messagebotWhatsapp.ts), so client components can import this without bundling that in.
export const QUALIFICATION_REASONS = ["NO_REPORT", "LOW_SCORE", "LOW_OUTSTANDING", "HAS_OVERDUE", "NOT_SALARIED", "PROVIDER_ERROR"] as const;
export const QUALIFICATION_REASON_LABEL: Record<string, string> = {
  NO_REPORT: "No CRIF report found (N/A)",
  LOW_SCORE: "CIBIL score 670 or below",
  LOW_OUTSTANDING: "Total outstanding ₹1,00,000 or below",
  HAS_OVERDUE: "Has an overdue account",
  NOT_SALARIED: "Not salaried (auto-apply is salaried-only)",
  PROVIDER_ERROR: "Credit bureau did not respond",
};

// The website only sends back the single reason it stopped checking at, but a lead is very often
// disqualified on several of the gate's rules at once. This re-runs every rule against the lead's
// own stored numbers (same thresholds as the labels above) so the detail view can list all of them,
// not just whichever one the website happened to report first.
export function junkReasons(lead: Pick<Lead, "qualificationReason" | "cibilScore" | "totalOutstanding" | "overdueAmount" | "employmentType">): string[] {
  const reasons = new Set<string>();
  if (lead.cibilScore == null) {
    // No score on record at all — only the website knows whether that's a missing report or a
    // provider error, so trust its stored reason rather than guessing between the two.
    if (lead.qualificationReason === "NO_REPORT" || lead.qualificationReason === "PROVIDER_ERROR") reasons.add(lead.qualificationReason);
  } else {
    if (lead.cibilScore <= 670) reasons.add("LOW_SCORE");
    if (lead.totalOutstanding != null && lead.totalOutstanding <= 100000) reasons.add("LOW_OUTSTANDING");
    if (lead.overdueAmount != null && lead.overdueAmount > 0) reasons.add("HAS_OVERDUE");
  }
  if (lead.employmentType && lead.employmentType !== "SALARIED") reasons.add("NOT_SALARIED");
  // Always keep whatever the website itself reported, even if our own re-check above missed it
  // (e.g. a threshold change on the website side we don't know about yet).
  if (lead.qualificationReason) reasons.add(lead.qualificationReason);
  return [...reasons];
}
