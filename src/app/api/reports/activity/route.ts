import { NextRequest, NextResponse } from "next/server";
import { getAllBranchUsers, getInactiveEmployeeIds, getTodayAttendanceByEmployeeId, verifySessionToken } from "@/lib/user-service";
import { activityCache } from "@/lib/api-caches";
import { backendErrorStatus } from "@/lib/cibil/backendApi";
import { pullCountsByEmployee, pullHistory } from "@/lib/cibil/reportStore";

const HISTORY_LIMIT = 200;

/** A staff member counts as currently working: dashboard login not suspended, and (when HRMS has a
 * matching employee record) their employment lifecycle hasn't ended (not Resigned/Terminated/etc). */
function isCurrentlyWorking(u: { role: string; status: string; employeeId?: string }, inactiveEmployeeIds: Set<string>) {
  if (u.role === "admin" || u.status !== "Active") return false;
  const employeeId = String(u.employeeId || "").toUpperCase().trim();
  return !employeeId || !inactiveEmployeeIds.has(employeeId);
}

/** Emails of staff who are currently working, lowercased. */
async function activeStaffEmails(): Promise<Set<string>> {
  const [users, inactiveEmployeeIds] = await Promise.all([getAllBranchUsers(), getInactiveEmployeeIds()]);
  const emails = new Set<string>();
  for (const u of users) {
    const key = String(u.email || "").toLowerCase().trim();
    if (key && isCurrentlyWorking(u, inactiveEmployeeIds)) emails.add(key);
  }
  return emails;
}

// Admin-only. No params: employee roster with per-employee pull counts.
// ?branch=X: latest pulls for a branch. ?email=X: one employee's pull history.
export async function GET(req: NextRequest) {
  try {
    const cookie = req.cookies.get("credit_dashboard_session");
    const session = cookie?.value ? verifySessionToken(cookie.value) : null;
    if (!session || session.role !== "admin") {
      return NextResponse.json({ success: false, error: "Admin access required" }, { status: 403 });
    }

    const { searchParams } = new URL(req.url);
    const branch = searchParams.get("branch");
    const email = searchParams.get("email");
    const range = { startDate: searchParams.get("startDate"), endDate: searchParams.get("endDate") };

    // Switching between list/summary or branch/employee in the Activity tab re-requests the
    // same data; serve repeats from memory. Cleared whenever a report is written or deleted.
    const cacheKey = searchParams.toString();
    const cached = activityCache.get(cacheKey);
    if (cached) return NextResponse.json({ success: true, ...cached });
    const respond = (payload: Record<string, any>) => {
      activityCache.set(cacheKey, payload);
      return NextResponse.json({ success: true, ...payload });
    };

    // ?summary=1[&branch=][&startDate=&endDate=]: pulls per employee (counts only, no rows).
    if (searchParams.get("summary") === "1") {
      return respond(await pullCountsByEmployee({ branch, ...range }));
    }

    if (email) {
      return respond({ reports: await pullHistory({ email }, range, HISTORY_LIMIT) });
    }

    if (branch) {
      const reports = await pullHistory({ branch }, range, HISTORY_LIMIT);
      const activeEmails = await activeStaffEmails();
      // Only hide pulls attributed to suspended branch staff; admin/customer pulls pass through.
      const filtered = reports.filter(
        (r: any) => r.fetched_by_type !== "branch" || activeEmails.has(String(r.fetched_by_email || "").toLowerCase())
      );
      return respond({ reports: filtered });
    }

    // Roster: staff live in RDS (staff-data), read once through the cached getAllBranchUsers().
    const inactiveEmployeeIds = await getInactiveEmployeeIds();
    const byEmail = new Map<string, any>();
    for (const u of await getAllBranchUsers()) {
      const key = String(u.email || "").toLowerCase().trim();
      if (key && isCurrentlyWorking(u, inactiveEmployeeIds) && !byEmail.has(key)) byEmail.set(key, u);
    }
    const [{ counts }, attendanceByEmployeeId] = await Promise.all([pullCountsByEmployee(), getTodayAttendanceByEmployeeId()]);
    const employees = Array.from(byEmail.entries()).map(([key, u]) => ({
      name: u.name || u.email,
      email: key,
      branch: u.branch || "Online",
      count: counts[key]?.count || 0,
      todayAttendance: attendanceByEmployeeId[String(u.employeeId || "").toUpperCase().trim()] || null,
    }));
    return respond({ employees });
  } catch (err: any) {
    console.error("GET /api/reports/activity error:", err);
    const status = backendErrorStatus(err);
    return NextResponse.json({ success: false, error: err.message }, { status });
  }
}
