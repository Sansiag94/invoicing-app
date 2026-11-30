"use client";

import { type ReactNode, useEffect, useMemo, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import type { Session } from "@supabase/supabase-js";
import { cn } from "@/lib/utils";
import Sidebar from "@/components/Sidebar";
import Navbar from "@/components/Navbar";
import LegalFooter from "@/components/LegalFooter";
import SupportAssistant from "@/components/SupportAssistant";
import { AppLanguageProvider, StaticAppLanguageProvider } from "@/components/ui/i18n";
import { clearPwaAppCache } from "@/lib/pwaCache";
import { APP_NAME } from "@/lib/appBrand";
import { authenticatedFetch, AUTH_REQUIRED_EVENT, EMAIL_VERIFICATION_REQUIRED_EVENT } from "@/utils/authenticatedFetch";
import { buildVerifyEmailPath, isEmailConfirmationRequiredMessage } from "@/lib/authClient";
import { prefetchPrivatePageData } from "@/utils/prefetchPageData";
import { disableClarityTracking, isClarityMarketingPath } from "@/utils/clarityPrivacy";
import { ensureSupabaseSessionRestored, isClientLogoutInProgress, startClientLogout, supabase } from "@/utils/supabase";
import { ensureWorkspaceSetup } from "@/utils/workspaceSetup";
import { Button } from "@/components/ui/button";
import { RefreshCw } from "lucide-react";

type AppFrameProps = {
  children: ReactNode;
};

type ShellBusinessBrand = {
  name: string;
  logoUrl: string | null;
  supportAssistantEnabled: boolean;
};

type AuthStatus = "checking" | "authenticated" | "unauthenticated";

const SESSION_RECHECK_DELAY_MS = 700;
const SESSION_RECHECK_ATTEMPTS = 3;

function wait(ms: number) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function shouldHideShell(pathname: string): boolean {
  return (
    pathname === "/" ||
    pathname === "/login" ||
    pathname === "/signup" ||
    pathname === "/imprint" ||
    pathname === "/privacy" ||
    pathname === "/terms" ||
    pathname === "/help" ||
    pathname === "/rechnung-software-schweiz" ||
    pathname === "/invoice-software-switzerland" ||
    pathname === "/verify-email" ||
    pathname === "/forgot-password" ||
    pathname === "/reset-password" ||
    pathname === "/settings/password" ||
    pathname.startsWith("/i/") ||
    pathname.startsWith("/invoice/pay/")
  );
}

function shouldShowLegalFooter(pathname: string, hideShell: boolean): boolean {
  return hideShell || pathname === "/settings" || pathname.startsWith("/settings/");
}

export default function AppFrame({ children }: AppFrameProps) {
  const pathname = usePathname();
  const router = useRouter();
  const hideShell = useMemo(() => shouldHideShell(pathname), [pathname]);
  const showLegalFooter = useMemo(() => shouldShowLegalFooter(pathname, hideShell), [hideShell, pathname]);
  const legalFooterSource = pathname === "/settings" || pathname.startsWith("/settings/")
    ? "settings"
    : "public";
  const [mobileSidebarState, setMobileSidebarState] = useState({
    open: false,
    pathname: "",
  });
  const [businessBrand, setBusinessBrand] = useState<ShellBusinessBrand | null>(null);
  const [authStatus, setAuthStatus] = useState<AuthStatus>(hideShell ? "authenticated" : "checking");
  const [setupError, setSetupError] = useState<string | null>(null);
  const [retryAttempt, setRetryAttempt] = useState(0);
  const mobileSidebarOpen =
    mobileSidebarState.open && mobileSidebarState.pathname === pathname;

  useEffect(() => {
    if (!isClarityMarketingPath(pathname)) {
      disableClarityTracking();
    }
  }, [pathname]);

  useEffect(() => {
    if (hideShell) {
      return;
    }

    let mounted = true;
    let unsubscribe = () => {};
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let retryCount = 0;

    async function getSessionWithGracePeriod() {
      await ensureSupabaseSessionRestored();

      for (let attempt = 0; attempt < SESSION_RECHECK_ATTEMPTS; attempt += 1) {
        const {
          data: { session },
        } = await supabase.auth.getSession();

        if (session?.access_token) {
          return session;
        }

        if (attempt < SESSION_RECHECK_ATTEMPTS - 1) {
          await wait(SESSION_RECHECK_DELAY_MS);
        }
      }

      return null;
    }

    function redirectToLogin(destination = "/login", options: { clearSession?: boolean } = {}) {
      if (!mounted) return;
      setBusinessBrand(null);
      if (options.clearSession) {
        startClientLogout();
        void clearPwaAppCache();
      }

      if (mounted) {
        setAuthStatus("unauthenticated");
        window.location.replace(destination);
      }
    }

    function handleAuthenticationRequired() {
      redirectToLogin("/login", { clearSession: true });
    }

    function handleEmailVerificationRequired(event: Event) {
      const email = (event as CustomEvent<{ email?: string | null }>).detail?.email;
      setBusinessBrand(null);
      setAuthStatus("unauthenticated");
      window.location.replace(buildVerifyEmailPath(email));
    }

    async function ensureWorkspaceReady(session: Session) {
      const response = await ensureWorkspaceSetup(session);
      if (!mounted) return false;

      if (response.ok) {
        setSetupError(null);
        return true;
      }

      const errorMessage = response.error ?? "Unable to load your workspace.";

      if (isEmailConfirmationRequiredMessage(errorMessage)) {
        window.location.replace(buildVerifyEmailPath(session.user.email));
        return false;
      }

      if (response.status === 423) {
        await startClientLogout();
        void clearPwaAppCache();
        window.location.replace("/login?workspace=closed");
        return false;
      }

      if (response.status === 401) {
        redirectToLogin("/login", { clearSession: true });
        return false;
      }

      setSetupError(response.retryAt
        ? "Your workspace is temporarily unavailable. You are still signed in. Please try again shortly."
        : errorMessage);
      if (response.retryAt && retryCount < 3 && !retryTimer) {
        retryCount += 1;
        retryTimer = setTimeout(() => {
          retryTimer = undefined;
          void initializeAuthState().catch(() => {
            if (mounted) setSetupError("Unable to connect. Please try again.");
          });
        }, Math.max(1000, response.retryAt - Date.now()));
      }
      return false;
    }

    async function initializeAuthState() {
      const session = await getSessionWithGracePeriod();

      if (!mounted) {
        return;
      }

      if (session?.access_token) {
        if (session.user && !session.user.email_confirmed_at) {
          const email = session.user.email?.trim();
          setAuthStatus("unauthenticated");
          window.location.replace(
            email ? `/verify-email?email=${encodeURIComponent(email)}` : "/verify-email"
          );
          return;
        }

        const workspaceReady = await ensureWorkspaceReady(session);
        if (!mounted || !workspaceReady) {
          return;
        }

        setAuthStatus("authenticated");
      } else {
        redirectToLogin("/login");
      }

      unsubscribe();
      const {
        data: { subscription },
      } = supabase.auth.onAuthStateChange((_event, nextSession) => {
        if (!mounted) {
          return;
        }

        if (!nextSession?.access_token) {
          setBusinessBrand(null);
          void getSessionWithGracePeriod().then((restoredSession) => {
            if (!mounted) {
              return;
            }

            if (restoredSession?.access_token) {
              void ensureWorkspaceReady(restoredSession).then((workspaceReady) => {
                if (!mounted || !workspaceReady) {
                  return;
                }

                setAuthStatus("authenticated");
              });
              return;
            }

            if (isClientLogoutInProgress()) {
              setBusinessBrand(null);
              setAuthStatus("unauthenticated");
              window.location.replace("/");
              return;
            }

            redirectToLogin("/login");
          }).catch(() => {
            if (mounted) setSetupError("Unable to connect. Please try again.");
          });
          return;
        }

        if (nextSession?.access_token) {
          if (nextSession.user && !nextSession.user.email_confirmed_at) {
            const email = nextSession.user.email?.trim();
            setAuthStatus("unauthenticated");
            window.location.replace(
              email ? `/verify-email?email=${encodeURIComponent(email)}` : "/verify-email"
            );
            return;
          }

          void ensureWorkspaceReady(nextSession).then((workspaceReady) => {
            if (!mounted || !workspaceReady) {
              return;
            }

            setAuthStatus("authenticated");
          });
          return;
        }
      });

      unsubscribe = () => {
        subscription.unsubscribe();
      };
    }

    void initializeAuthState().catch(() => {
      if (mounted) setSetupError("Unable to connect. You are still signed in. Please try again.");
    });

    window.addEventListener(AUTH_REQUIRED_EVENT, handleAuthenticationRequired);
    window.addEventListener(EMAIL_VERIFICATION_REQUIRED_EVENT, handleEmailVerificationRequired);

    return () => {
      mounted = false;
      clearTimeout(retryTimer);
      unsubscribe();
      window.removeEventListener(AUTH_REQUIRED_EVENT, handleAuthenticationRequired);
      window.removeEventListener(EMAIL_VERIFICATION_REQUIRED_EVENT, handleEmailVerificationRequired);
    };
  }, [hideShell, retryAttempt]);

  useEffect(() => {
    if (hideShell || authStatus !== "authenticated") {
      return;
    }

    let cancelled = false;
    const prefetchRoutes = () => {
      if (cancelled) return;
      ["/dashboard", "/clients", "/invoices", "/catalog", "/expenses", "/analytics", "/settings"].forEach((route) => {
        router.prefetch(route);
      });
      void prefetchPrivatePageData();
    };

    const requestIdleCallback =
      typeof window !== "undefined" ? window.requestIdleCallback : undefined;
    const cancelIdleCallback =
      typeof window !== "undefined" ? window.cancelIdleCallback : undefined;

    if (requestIdleCallback && cancelIdleCallback) {
      const idleId = requestIdleCallback(prefetchRoutes, { timeout: 3000 });
      return () => {
        cancelled = true;
        cancelIdleCallback(idleId);
      };
    }

    const timeoutId = window.setTimeout(prefetchRoutes, 1200);
    return () => {
      cancelled = true;
      window.clearTimeout(timeoutId);
    };
  }, [authStatus, hideShell, router]);

  useEffect(() => {
    if (hideShell || authStatus !== "authenticated") {
      return;
    }

    let mounted = true;

    (async () => {
      try {
        const response = await authenticatedFetch("/api/business");
        if (!response.ok) {
          if (response.status === 423) {
            setBusinessBrand(null);
            startClientLogout();
            void clearPwaAppCache();
            if (mounted) {
              window.location.replace("/login?workspace=closed");
            }
          }
          return;
        }

        const business = (await response.json()) as {
          name?: string;
          logoUrl?: string | null;
          supportAssistantEnabled?: boolean;
        };
        if (!mounted) {
          return;
        }

        setBusinessBrand({
          name: business.name?.trim() || APP_NAME,
          logoUrl: business.logoUrl ?? null,
          supportAssistantEnabled: Boolean(business.supportAssistantEnabled),
        });
      } catch (error) {
        console.error("Unable to load shell branding:", error);
      }
    })();

    return () => {
      mounted = false;
    };
  }, [authStatus, hideShell]);

  useEffect(() => {
    function handleSupportPreferenceChange(event: Event) {
      const enabled = Boolean((event as CustomEvent<{ enabled?: boolean }>).detail?.enabled);
      setBusinessBrand((current) => current ? { ...current, supportAssistantEnabled: enabled } : current);
    }

    window.addEventListener("support-assistant-preference-changed", handleSupportPreferenceChange);
    return () => {
      window.removeEventListener("support-assistant-preference-changed", handleSupportPreferenceChange);
    };
  }, []);

  const openMobileSidebar = () =>
    setMobileSidebarState({
      open: true,
      pathname,
    });

  const closeMobileSidebar = () =>
    setMobileSidebarState({
      open: false,
      pathname,
    });

  if (hideShell) {
    return (
      <StaticAppLanguageProvider>
        <div className="flex min-h-screen flex-col bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
          <main className="flex-1 px-4 py-6 md:px-8 md:py-8">
            <div className="mx-auto w-full max-w-7xl">{children}</div>
          </main>
          {showLegalFooter ? <LegalFooter linkSource={legalFooterSource} /> : null}
        </div>
      </StaticAppLanguageProvider>
    );
  }

  if (authStatus !== "authenticated") {
    return (
      <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
        <main className="flex min-h-screen items-center justify-center px-4 py-6 md:px-8 md:py-8">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white px-6 py-8 text-center shadow-sm dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100">
            <p role={setupError ? "alert" : "status"} className="text-sm text-slate-500 dark:text-slate-400">
              {setupError ?? "Checking your session..."}
            </p>
            {setupError ? <Button className="mt-4" onClick={() => setRetryAttempt((value) => value + 1)}>
              <RefreshCw className="mr-2 h-4 w-4" /> Retry
            </Button> : null}
          </div>
        </main>
      </div>
    );
  }

  return (
    <AppLanguageProvider>
      <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
        <button
          type="button"
          className={cn(
            "fixed inset-0 z-30 bg-black/40 transition-opacity md:hidden",
            mobileSidebarOpen ? "opacity-100" : "pointer-events-none opacity-0"
          )}
          onClick={closeMobileSidebar}
          aria-label="Close navigation"
        />

        <aside
          className={cn(
            "fixed inset-y-0 left-0 z-40 w-72 max-w-[85vw] border-r border-slate-200 bg-white shadow-lg transition-transform dark:border-slate-800 dark:bg-slate-950 md:hidden",
            mobileSidebarOpen ? "translate-x-0" : "-translate-x-full"
          )}
        >
          <Sidebar onNavigate={closeMobileSidebar} businessBrand={businessBrand} />
        </aside>

        <div className="flex min-h-screen min-w-0 flex-1 flex-col">
          <Navbar onOpenMenu={openMobileSidebar} businessBrand={businessBrand} />
          <main className="flex-1 px-4 py-6 md:px-8 md:py-8">
            <div className="mx-auto w-full max-w-7xl">{children}</div>
          </main>
          {showLegalFooter ? <LegalFooter linkSource={legalFooterSource} /> : null}
          <SupportAssistant enabled={Boolean(businessBrand?.supportAssistantEnabled)} />
        </div>
      </div>
    </AppLanguageProvider>
  );
}
