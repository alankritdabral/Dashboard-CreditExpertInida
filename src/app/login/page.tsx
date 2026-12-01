"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Logo } from "@/components/Logo";
import { useAuth } from "@/lib/auth-context";
import {
  Lock,
  Mail,
  AlertCircle,
  Loader2,
  ArrowRight,
  Shield,
} from "lucide-react";

export default function LoginPage() {
  const router = useRouter();
  const { login } = useAuth();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  // email: ask who you are. password: sign in with your HRMS password (everyone, admins included).
  // otp: admin only, an emailed code, offered as an alternative to the password.
  const [step, setStep] = useState<"email" | "password" | "otp">("email");
  const [canUseCode, setCanUseCode] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const askEmail = async (mode?: "otp") => {
    const res = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(mode ? { email, mode } : { email }),
    });
    const data = await res.json().catch(() => ({}));
    if (!data.success) throw new Error(data.error || "Could not start sign-in. Try again.");
    setCanUseCode(!!data.canUseCode);
    setStep(data.step === "otp" ? "otp" : "password");
  };

  const requestCode = async () => {
    setErrorMessage(null);
    setLoading(true);
    try {
      await askEmail("otp");
    } catch (err: any) {
      setErrorMessage(err.message);
    }
    setLoading(false);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setErrorMessage(null);

    try {
      if (step === "email") {
        if (!email) throw new Error("Please enter your work email.");
        await askEmail();
        setLoading(false);
        return;
      }

      if (step === "password" && !password) throw new Error("Please enter your password.");
      if (step === "otp" && !code.trim()) throw new Error("Please enter the code from WhatsApp.");

      const res = step === "otp" ? await login(email, code.trim(), "otp") : await login(email, password);
      if (res.success) {
        router.push(res.role === "admin" ? "/admin" : "/branch");
        return;
      }
      throw new Error(res.error || "Authentication failed. Check your credentials.");
    } catch (err: any) {
      setErrorMessage(err.message);
      setLoading(false);
    }
  };

  const resendCode = async () => {
    setErrorMessage(null);
    setLoading(true);
    try {
      await askEmail("otp");
      setCode("");
    } catch (err: any) {
      setErrorMessage(err.message);
    }
    setLoading(false);
  };

  const changeEmail = () => {
    setStep("email");
    setPassword("");
    setCode("");
    setCanUseCode(false);
    setErrorMessage(null);
  };

  const inputCls =
    "w-full bg-slate-50/70 border border-slate-200 rounded-xl pl-10 pr-3.5 py-3 min-h-[44px] text-base sm:text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:bg-white focus:border-[#FF5A00] focus:ring-2 focus:ring-[#FF5A00]/20 transition-all font-medium";

  return (
    <div className="min-h-dvh bg-[#FFF8F3] flex flex-col items-center justify-center px-4 py-6 sm:p-6 relative overflow-hidden">
      <div className="absolute top-1/4 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[28rem] sm:w-[38rem] h-[28rem] sm:h-[38rem] bg-brand-200/40 rounded-full blur-3xl pointer-events-none" />
      <div className="absolute bottom-10 right-1/4 w-[28rem] h-[28rem] bg-brand-100/60 rounded-full blur-3xl pointer-events-none" />

      <div className="w-full max-w-md relative z-10 space-y-6">
        <div className="flex flex-col items-center gap-3 text-center">
          <Link href="/" className="inline-block group">
            <Logo size="lg" className="mx-auto group-hover:opacity-90 transition-opacity" />
          </Link>
          <div className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full bg-brand-50 border border-brand-200 text-xs text-[#FF5A00] font-bold shadow-2xs">
            <Shield className="w-3.5 h-3.5 text-[#FF5A00]" />
            Operations & Control Portal
          </div>
        </div>

        <div className="bg-white rounded-3xl border border-slate-200/90 p-5 sm:p-8 shadow-xl shadow-slate-900/5 space-y-5">
          <div className="border-b border-slate-100 pb-3">
            <h2 className="text-base font-extrabold text-slate-900">Sign In</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {step === "otp" ? "Enter the 6-digit code we sent you." : step === "password" ? "Enter your password." : "Enter your work email to continue."}
            </p>
          </div>

          {errorMessage && (
            <div role="alert" className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs flex items-start gap-2.5 animate-fadeIn">
              <AlertCircle className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
              <span>{errorMessage}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label htmlFor="login-email" className="block text-xs font-bold text-slate-700 mb-1.5">
                Work Email Address
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  id="login-email"
                  type="email"
                  required
                  autoComplete="username"
                  value={email}
                  readOnly={step !== "email"}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@creditexpertindia.com"
                  className={inputCls}
                />
              </div>
            </div>

            {step === "password" && (
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label htmlFor="login-password" className="text-xs font-bold text-slate-700">Password</label>
                <Link
                  href="/forgot-password"
                  className="inline-flex items-center min-h-[44px] -my-3 text-xs font-semibold text-[#FF5A00] hover:underline"
                >
                  Forgot password?
                </Link>
              </div>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  id="login-password"
                  type="password"
                  required
                  autoFocus
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••••••"
                  className={inputCls}
                />
              </div>
              {canUseCode && (
                <button type="button" onClick={requestCode} disabled={loading} className="min-h-[44px] mt-1 text-xs font-semibold text-slate-500 hover:underline cursor-pointer disabled:opacity-60">
                  Email me a code instead
                </button>
              )}
            </div>
            )}

            {step === "otp" && (
              <div>
                <label htmlFor="login-code" className="block text-xs font-bold text-slate-700 mb-1.5">
                  6-digit code
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    id="login-code"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    required
                    autoFocus
                    value={code}
                    onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
                    placeholder="123456"
                    className={inputCls}
                  />
                </div>
                <div className="flex items-center justify-between mt-1">
                  <button type="button" onClick={resendCode} disabled={loading} className="min-h-[44px] text-xs font-semibold text-[#FF5A00] hover:underline cursor-pointer disabled:opacity-60">
                    Send a new code
                  </button>
                  <button type="button" onClick={changeEmail} className="min-h-[44px] text-xs font-semibold text-slate-500 hover:underline cursor-pointer">
                    Use a different email
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => { setStep("password"); setCode(""); setErrorMessage(null); }}
                  className="min-h-[44px] mt-1 text-xs font-semibold text-slate-500 hover:underline cursor-pointer"
                >
                  Use your password instead
                </button>
              </div>
            )}


            <button
              type="submit"
              disabled={loading}
              className="w-full min-h-[48px] py-3.5 rounded-xl text-sm font-bold transition-all flex items-center justify-center gap-2 shadow-lg cursor-pointer bg-[#FF5A00] hover:bg-brand-600 text-white shadow-[#FF5A00]/25 disabled:opacity-70 disabled:cursor-not-allowed"
            >
              {loading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  {step === "email" ? "Checking..." : "Verifying..."}
                </>
              ) : (
                <>
                  {step === "email" ? "Continue" : "Sign In"}
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
