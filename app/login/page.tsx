"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  getRememberSessionPreference,
  setRememberSession,
  startClientLogout,
  supabase,
  syncSessionPersistence,
} from "@/utils/supabase";
import AuthSplitShell from "@/components/AuthSplitShell";
import RedirectIfAuthenticated from "@/components/RedirectIfAuthenticated";
import { buildVerifyEmailPath, isEmailConfirmationRequiredMessage } from "@/lib/authClient";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";

export default function LoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [rememberMe, setRememberMe] = useState(() => getRememberSessionPreference());
  const [isLoading, setIsLoading] = useState(false);
  const [workspaceClosed, setWorkspaceClosed] = useState(false);
  const [setupFailed, setSetupFailed] = useState(false);
  const router = useRouter();
  const { toast } = useToast();

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }

    const params = new URLSearchParams(window.location.search);
    setWorkspaceClosed(params.get("workspace") === "closed");
    setSetupFailed(params.get("setup") === "failed");
  }, []);

  const handleLogin = async () => {
    setIsLoading(true);
    try {
      setRememberSession(rememberMe);
      const { data, error } = await supabase.auth.signInWithPassword({
        email,
        password,
      });

      if (error) {
        if (isEmailConfirmationRequiredMessage(error.message)) {
          toast({
            title: "Confirm your email first",
            description: "Open the verification email, then log in again.",
            variant: "info",
          });
          router.replace(buildVerifyEmailPath(email));
          return;
        }

        toast({
          title: "Unable to log in",
          description: error.message,
          variant: "error",
        });
        return;
      }

      const accessToken = data.session?.access_token;
      if (!accessToken) {
        toast({
          title: "Login incomplete",
          description: "Login succeeded, but no session token is available.",
          variant: "error",
        });
        return;
      }

      syncSessionPersistence(data.session);

      const syncResponse = await fetch("/api/create-user", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      });

      if (!syncResponse.ok) {
        let result: { error?: string } = {};
        try {
          result = (await syncResponse.json()) as { error?: string };
        } catch {
          result = {};
        }
        await startClientLogout();

        if (isEmailConfirmationRequiredMessage(result?.error)) {
          toast({
            title: "Confirm your email first",
            description: "Open the verification email, then log in again.",
            variant: "info",
          });
          router.replace(buildVerifyEmailPath(email));
          return;
        }

        if (syncResponse.status === 423) {
          router.replace("/login?workspace=closed");
        }

        toast({
          title: "Account setup failed",
          description:
            result?.error === "Server Error"
              ? "Login worked, but the workspace could not be prepared. Please try again in a moment."
              : result?.error ?? "Failed to initialize account",
          variant: "error",
        });
        return;
      }

      router.replace("/dashboard");
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <>
      <RedirectIfAuthenticated />
      <AuthSplitShell
        eyebrow="Log in"
        title="Welcome back"
        description="Access your workspace and pick up right where your invoicing left off."
        alternateText="Need a new account instead?"
        alternateLabel="Create account"
        alternateHref="/signup"
      >
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            void handleLogin();
          }}
        >
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-700 dark:bg-slate-900">
            <div className="space-y-4">
              {workspaceClosed ? (
                <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
                  This workspace has been closed. Access has been removed, and legally required
                  records may still be retained.
                </div>
              ) : null}
              {setupFailed ? (
                <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
                  Login worked, but the workspace could not be prepared. Please try again in a
                  moment.
                </div>
              ) : null}
              <div className="space-y-2">
                <Label htmlFor="email">Email</Label>
                <Input
                  id="email"
                  type="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  autoComplete="email"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="password">Password</Label>
                <PasswordInput
                  id="password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  autoComplete="current-password"
                />
              </div>
              <div className="flex justify-end">
                <Link
                  href="/forgot-password"
                  className="text-sm font-medium text-slate-600 transition-colors hover:text-slate-900 dark:text-slate-300 dark:hover:text-slate-100"
                >
                  Forgot password?
                </Link>
              </div>
              <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-slate-200 bg-slate-50 px-3 py-3 text-sm text-slate-600 dark:border-slate-700 dark:bg-slate-950/60 dark:text-slate-300">
                <input
                  type="checkbox"
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-slate-900 dark:border-slate-600 dark:bg-slate-900"
                  checked={rememberMe}
                  onChange={(event) => setRememberMe(event.target.checked)}
                />
                <span>
                  <span className="block font-medium text-slate-900 dark:text-slate-100">Keep me logged in</span>
                  <span className="block text-xs text-slate-500 dark:text-slate-400">
                    Stay signed in on this device after you close the browser.
                  </span>
                </span>
              </label>
              <Button
                className="w-full"
                type="submit"
                disabled={isLoading || !email.trim() || !password.trim()}
              >
                {isLoading ? "Logging in..." : "Log in"}
              </Button>
              <p className="text-xs leading-5 text-slate-500 dark:text-slate-400">
                Policy links:{" "}
                <Link href="/terms" className="font-medium underline underline-offset-4">
                  Terms of Service
                </Link>{" "}
                and{" "}
                <Link href="/privacy" className="font-medium underline underline-offset-4">
                  Privacy Policy
                </Link>
                .
              </p>
            </div>
          </div>
        </form>
      </AuthSplitShell>
    </>
  );
}
