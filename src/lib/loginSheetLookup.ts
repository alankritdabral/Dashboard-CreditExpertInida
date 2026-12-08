/**
 * Cross-reference leads against the HRMS Login Sheet (file-wise log of customers sent to banks),
 * stored in RDS and reached through the same backend `/internal/staff-data` API the HRMS uses.
 * Lets the dashboard show, for a lead, whether that customer ever reached a bank (PAN + status),
 * without the dashboard touching RDS directly.
 */
import { backendRequest } from "@/lib/cibil/backendApi";

export interface LoginSheetMatch {
  pan: string[];
  statuses: string[];
  banks: string[];
  rows: number;
}

type StoredDoc = { id: string; data: Record<string, unknown>; version: number };

function normPhone(p: unknown): string {
  const d = String(p ?? "").replace(/\D/g, "");
  return d.length > 10 ? d.slice(-10) : d;
}

async function fetchAllEntries(): Promise<StoredDoc[]> {
  const { docs } = await backendRequest<{ docs: StoredDoc[] }>("GET", "/login_sheet", {
    basePath: "/internal/staff-data",
    query: { limit: 100000 },
  });
  return docs;
}

// Module-scope cache: the login sheet can hold thousands of rows, and every lead-panel load would
// otherwise re-fetch and re-group all of them. Short TTL so a just-added entry shows up soon.
let cache: { at: number; map: Map<string, LoginSheetMatch> } | null = null;
const CACHE_TTL_MS = 60_000;

/** Phone (last 10 digits) -> what the login sheet knows about that customer, across every row/bank. */
export async function getLoginSheetMatches(): Promise<Map<string, LoginSheetMatch>> {
  if (cache && Date.now() - cache.at < CACHE_TTL_MS) return cache.map;
  const docs = await fetchAllEntries();
  const map = new Map<string, LoginSheetMatch>();
  for (const doc of docs) {
    const phone = normPhone(doc.data.phone);
    if (!phone) continue;
    const pan = String(doc.data.panNo || "").trim();
    const status = String(doc.data.status || "").trim();
    const bank = String(doc.data.bankName || "").trim();
    const existing = map.get(phone) || { pan: [], statuses: [], banks: [], rows: 0 };
    if (pan && !existing.pan.includes(pan)) existing.pan.push(pan);
    if (status && !existing.statuses.includes(status)) existing.statuses.push(status);
    if (bank && !existing.banks.includes(bank)) existing.banks.push(bank);
    existing.rows += 1;
    map.set(phone, existing);
  }
  cache = { at: Date.now(), map };
  return map;
}
