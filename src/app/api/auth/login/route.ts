import { NextRequest, NextResponse } from "next/server";
import { createSessionToken, getUserByEmail } from "@/lib/user-service";
import { verifyPassword } from "@/lib/password";
import { ADMIN_CHALLENGE_COOKIE, isAdminEmail, issueAdminChallenge, verifyAdminChallenge } from "@/lib/adminOtp";

// Two calls, one endpoint:
//   { email }                -> { step: "password" } ask for their HRMS password — the default for
//                                everyone, admins included.
//   { email, mode: "otp" }   -> { step: "otp" }      admin address only: emails a 6-digit code, for
//                                when they'd rather not use their password.
//   { email, otp }           -> session, admin only: verifies the emailed code.
//   { email, password }      -> session for anyone whose account verifies against the backend — the
//                                SAME password the person uses to sign into HRMS.
export async function POST(req: NextRequest) {
  try {
    const { email, password, otp, mode } = await req.json();
    const cleanEmail = typeof email === "string" ? email.trim().toLowerCase() : "";
    if (!cleanEmail || !cleanEmail.includes("@")) {
      return NextResponse.json({ success: false, error: "Please enter a valid work email." }, { status: 400 });
    }

    const admin = isAdminEmail(cleanEmail);

    // Admin: verify the emailed code.
    if (admin && otp !== undefined) {
      if (!verifyAdminChallenge(cleanEmail, String(otp), req.cookies.get(ADMIN_CHALLENGE_COOKIE)?.value)) {
        return NextResponse.json({ success: false, error: "That code is wrong or has expired. Request a new one." }, { status: 401 });
      }
      const res = startSession({
        id: `admin_${cleanEmail}`,
        name: cleanEmail.split("@")[0],
        email: cleanEmail,
        role: "admin",
        branch: "All",
        employeeId: "ADMIN",
        status: "Active",
        createdAt: new Date().toISOString(),
      });
      res.cookies.delete(ADMIN_CHALLENGE_COOKIE);
      return res;
    }

    // First call for this email: tell the client which field to show next. Password is the default
    // for everyone; an admin can explicitly ask for the emailed code instead via mode: "otp".
    if (password === undefined && otp === undefined) {
      if (admin && mode === "otp") {
        let challenge: string;
        try {
          challenge = await issueAdminChallenge(cleanEmail);
        } catch (err) {
          console.error("[Auth Login] Could not email the admin code:", err);
          return NextResponse.json({ success: false, error: "Could not send the code. Please try again shortly." }, { status: 503 });
        }
        const res = NextResponse.json({ success: true, step: "otp" });
        res.cookies.set({ name: ADMIN_CHALLENGE_COOKIE, value: challenge, httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/api/auth/login", maxAge: 600 });
        return res;
      }
      return NextResponse.json({ success: true, step: "password", canUseCode: admin });
    }

    if (!password) {
      return NextResponse.json({ success: false, error: "Email and password are required." }, { status: 400 });
    }

    // Password login — verified against the account's real stored password (the same one used to
    // sign into HRMS), not just accepted. Works for admins (as an alternative to the emailed code)
    // and for every branch/lead employee.
    const account = await getUserByEmail(cleanEmail);
    if (!account || !verifyPassword(String(password), account.password)) {
      return NextResponse.json({ success: false, error: "Invalid email or password." }, { status: 401 });
    }
    if (account.status !== "Active") {
      return NextResponse.json({ success: false, error: "This account is not active. Contact your admin." }, { status: 403 });
    }

    return startSession({
      id: account.id,
      name: account.name,
      email: account.email,
      role: admin || account.role === "admin" ? "admin" : "branch",
      branch: account.branch,
      employeeId: account.employeeId,
      status: account.status,
      createdAt: account.createdAt,
    });
  } catch (err: any) {
    console.error("Login API error:", err);
    return NextResponse.json({ success: false, error: err.message || "Internal server error" }, { status: 500 });
  }
}

function startSession(user: { id: string; name: string; email: string; role: "admin" | "branch"; branch: string; employeeId?: string; status: string; createdAt: string }) {
  const expiresAt = Date.now() + 24 * 60 * 60 * 1000;
  const sessionToken = createSessionToken({
    sessionId: `sess_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`,
    userId: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    branch: user.branch,
    employeeId: user.employeeId,
    createdAt: Date.now(),
    expiresAt,
  });

  const response = NextResponse.json({
    success: true,
    message: "Authentication successful.",
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      branch: user.branch,
      employeeId: user.employeeId,
      status: user.status,
      createdAt: user.createdAt,
    },
  });

  response.cookies.set({
    name: "credit_dashboard_session",
    value: sessionToken,
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    expires: new Date(expiresAt),
  });

  return response;
}
