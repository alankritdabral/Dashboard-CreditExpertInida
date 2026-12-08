import { NextRequest, NextResponse } from "next/server";
import { verifySessionToken } from "@/lib/user-service";
import { getLoginSheetMatches } from "@/lib/loginSheetLookup";

// Phone (last 10 digits) -> HRMS Login Sheet match, for every lead at once.
export async function GET(req: NextRequest) {
  const cookie = req.cookies.get("credit_dashboard_session");
  const session = cookie?.value ? verifySessionToken(cookie.value) : null;
  if (!session) {
    return NextResponse.json({ success: false, error: "Authentication required" }, { status: 401 });
  }
  try {
    const map = await getLoginSheetMatches();
    return NextResponse.json({ success: true, matches: Object.fromEntries(map) });
  } catch (err: unknown) {
    console.error("GET /api/leads/login-sheet error:", err);
    return NextResponse.json({ success: false, error: "Could not load the login sheet" }, { status: 500 });
  }
}
