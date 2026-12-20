import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Navigate, useLocation } from "react-router";
import { useTheme } from "next-themes";
import { parseMagicFragment, safeNext, type SignInMethods } from "@pm/core";
import {
  ArrowRight,
  CircleAlert,
  KeyRound,
  LockKeyhole,
  Mail,
  Moon,
  ShieldCheck,
  Sun,
} from "@/components/animate-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { PageSkeleton } from "@/components/states";
import { useSession } from "@/lib/session";

async function post<T>(path: string, body: unknown): Promise<T> {
  const response = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) throw new Error(json.error ?? "Something went wrong. Try again.");
  return json;
}

function BrandMark() {
  return (
    <div className="login-brand">
      <span className="login-brand-icon" aria-hidden>P</span>
      <span className="flex flex-col">
        <span className="login-brand-name">Projects</span>
        <span className="login-brand-caption">humza.website</span>
      </span>
    </div>
  );
}

function ThemeToggle() {
  const { resolvedTheme, setTheme } = useTheme();
  const dark = resolvedTheme !== "light";
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      aria-label={dark ? "Switch to light theme" : "Switch to dark theme"}
      className="login-theme-toggle"
      onClick={() => setTheme(dark ? "light" : "dark")}
    >
      {dark ? <Sun className="size-4" /> : <Moon className="size-4" />}
    </Button>
  );
}

function GoogleGlyph() {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className="size-4 shrink-0">
      <path fill="#4285F4" d="M21.6 12.23c0-.71-.06-1.4-.18-2.06H12v3.9h5.38a4.6 4.6 0 0 1-2 3.02v2.5h3.24c1.9-1.75 2.98-4.32 2.98-7.36Z" />
      <path fill="#34A853" d="M12 22c2.7 0 4.97-.9 6.62-2.41l-3.24-2.5c-.9.6-2.05.96-3.38.96-2.6 0-4.8-1.76-5.59-4.12H3.06v2.58A10 10 0 0 0 12 22Z" />
      <path fill="#FBBC05" d="M6.41 13.93A6 6 0 0 1 6.1 12c0-.67.11-1.32.31-1.93V7.49H3.06A10 10 0 0 0 2 12c0 1.62.39 3.15 1.06 4.51l3.35-2.58Z" />
      <path fill="#EA4335" d="M12 5.95c1.47 0 2.79.5 3.82 1.5l2.87-2.87A9.62 9.62 0 0 0 12 2a10 10 0 0 0-8.94 5.49l3.35 2.58C7.2 7.71 9.4 5.95 12 5.95Z" />
    </svg>
  );
}

function LoginLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="login-page">
      <section className="login-story">
        <div className="login-story-top">
          <BrandMark />
          <ThemeToggle />
        </div>

        <div className="login-story-copy">
          <p className="login-eyebrow">Projects · humza.website</p>
          <h1>
            All your work,
            <br />
            in one <em>calm orbit.</em>
          </h1>
          <p className="login-story-description">
            Tickets, blockers, agents and updates move together in one quiet command centre — so you always know
            what is next, what is stuck, and who is unblocking it.
          </p>
        </div>

        <footer className="login-story-footer">
          <span>Invite-only workspace · secure one-time sign-in</span>
        </footer>

        <div aria-hidden className="login-orbit login-orbit-one" />
        <div aria-hidden className="login-orbit login-orbit-two" />
      </section>

      <section className="login-panel">
        <div className="login-form-wrap">{children}</div>
      </section>
    </main>
  );
}

function AuthHeader({
  kicker,
  subtitle,
  icon = "lock",
}: {
  kicker: string;
  subtitle: React.ReactNode;
  icon?: "lock" | "key";
}) {
  const Icon = icon === "key" ? KeyRound : LockKeyhole;
  return (
    <header>
      <div className="login-lock" aria-hidden>
        <Icon className="size-6" />
      </div>
      <p className="login-kicker">{kicker}</p>
      <h1>Sign in</h1>
      <p className="login-subtitle">{subtitle}</p>
    </header>
  );
}

function Alert({ children }: { children: React.ReactNode }) {
  return (
    <div role="alert" className="login-alert">
      <CircleAlert className="mt-0.5 size-4 shrink-0" />
      <span>{children}</span>
    </div>
  );
}

export function LoginPage() {
  const { session, reload } = useSession();
  const location = useLocation();
  const next = useMemo(() => safeNext(new URLSearchParams(location.search).get("next")), [location.search]);
  const failed = new URLSearchParams(location.search).get("signin") === "failed";
  // Read the emailed token once, then take it out of the address bar and history.
  const [magic] = useState(() => parseMagicFragment(window.location.hash));
  useEffect(() => {
    if (window.location.hash) history.replaceState(null, "", window.location.pathname + window.location.search);
  }, []);

  const [methods, setMethods] = useState<SignInMethods | null>(null);
  const [problem, setProblem] = useState("");
  const [sentTo, setSentTo] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetch("/api/auth/methods")
      .then((response) => response.json())
      .then((body: { methods?: SignInMethods }) => setMethods(body.methods ?? { link: false, google: false }))
      .catch(() => setMethods({ link: false, google: false }));
  }, []);

  if (session.status === "loading") return <PageSkeleton />;
  if (session.status === "disabled") return <Navigate to="/" replace />;
  if (session.status === "signed-in") return <Navigate to={magic?.next ?? next} replace />;

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setProblem("");
    try {
      await work();
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "Something went wrong. Try again.");
    } finally {
      setBusy(false);
    }
  };

  if (session.status === "no-account") {
    return (
      <LoginLayout>
        <AuthHeader
          kicker="Account required"
          subtitle="You are signed in, but this email address is not attached to a workspace yet."
        />
        <p className="mt-5 rounded-xl border border-border/70 bg-muted/35 px-3.5 py-3 text-sm leading-6 text-muted-foreground">
          You are signed in as <strong className="font-medium text-foreground">{session.user.email}</strong>, but this
          address does not belong to an account yet. Ask the person who invited you to send the invitation again.
        </p>
        <Button
          variant="outline"
          className="login-secondary-button mt-4 h-11 w-full"
          onClick={() => void fetch("/api/auth/logout", { method: "POST" }).then(reload)}
        >
          Sign out
        </Button>
      </LoginLayout>
    );
  }

  if (magic) {
    return (
      <LoginLayout>
        <AuthHeader
          icon="key"
          kicker="One-time link"
          subtitle="Your email link is ready. Press Continue to finish signing in on this device."
        />
        {problem && (
          <div className="mt-5">
            <Alert>{problem}</Alert>
          </div>
        )}
        <Button
          className="login-primary-button mt-6 h-11 w-full"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              await post("/api/auth/magic", { token: magic.token });
              await reload();
            })
          }
        >
          <span>Continue</span>
          <ArrowRight className="size-4" />
        </Button>
        <p className="login-security">
          <ShieldCheck className="size-3.5 text-primary" />
          <span>The token was removed from the address bar before this screen opened.</span>
        </p>
      </LoginLayout>
    );
  }

  const sendLink = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const email = String(new FormData(event.currentTarget).get("email") ?? "").trim();
    void run(async () => {
      await post("/api/auth/link", { email, next });
      setSentTo(email);
      setCode("");
    });
  };

  const signInWithCode = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (code.length !== 6) return;
    void run(async () => {
      await post("/api/auth/code", { email: sentTo, code });
      await reload();
    });
  };

  const showDivider = Boolean(methods?.google && methods?.link && !sentTo);

  return (
    <LoginLayout>
      <AuthHeader
        kicker="Invite-only access"
        subtitle="Use the email address your invitation was sent to. We will send a one-time link and 6-digit code - no password needed."
      />

      <div className="mt-7 space-y-4">
        {failed && (
          <Alert>
            That sign-in did not finish. The link may have expired or already been used, or the address is not invited.
          </Alert>
        )}
        {problem && <Alert>{problem}</Alert>}

        {methods === null ? (
          <div className="space-y-3" role="status" aria-busy="true" aria-label="Loading sign-in options">
            <Skeleton className="h-11 w-full rounded-lg" />
            <Skeleton className="h-5 w-36 rounded-md" />
            <Skeleton className="h-11 w-full rounded-lg" />
            <Skeleton className="h-11 w-full rounded-lg" />
          </div>
        ) : (
          <>
            {methods.google && (
              <Button
                type="button"
                variant="outline"
                className="login-provider-button h-11 w-full justify-center gap-2.5 rounded-lg text-sm font-medium"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    const { url } = await post<{ url: string }>("/api/auth/google", { next });
                    window.location.assign(url);
                  })
                }
              >
                <GoogleGlyph />
                Continue with Google
              </Button>
            )}

            {showDivider && (
              <div className="flex items-center gap-3 py-0.5" aria-hidden>
                <span className="h-px flex-1 bg-border/80" />
                <span className="text-[10px] font-medium uppercase tracking-[0.16em] text-muted-foreground">
                  or continue with email
                </span>
                <span className="h-px flex-1 bg-border/80" />
              </div>
            )}

            {methods.link &&
              (sentTo ? (
                <>
                  <div role="status" className="login-status">
                    <div className="flex items-start gap-3">
                      <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                        <Mail className="size-4" />
                      </span>
                      <div className="min-w-0">
                        <p className="font-medium text-foreground">Check your inbox</p>
                        <p className="mt-1 text-muted-foreground">
                          If <strong className="break-all font-medium text-foreground">{sentTo}</strong> is invited, a
                          sign-in link and 6-digit code are on their way. Use the link, or enter the code below. Each
                          works once, for 15 minutes.
                        </p>
                        <button
                          type="button"
                          className="mt-2.5 text-xs font-semibold text-primary underline underline-offset-4 hover:opacity-80"
                          onClick={() => {
                            setSentTo("");
                            setCode("");
                            setProblem("");
                          }}
                        >
                          Use another address
                        </button>
                      </div>
                    </div>
                  </div>
                  <form className="login-form mt-4" onSubmit={signInWithCode}>
                    <div className="grid gap-1.5">
                      <Label htmlFor="login-code">Sign-in code</Label>
                      <Input
                        id="login-code"
                        name="code"
                        value={code}
                        onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
                        autoComplete="one-time-code"
                        inputMode="numeric"
                        pattern="[0-9]*"
                        maxLength={12}
                        placeholder="123456"
                        required
                        className="login-input h-11 rounded-lg text-center font-mono text-lg tracking-[0.35em]"
                      />
                      <p className="text-xs text-muted-foreground">
                        Copy and paste the 6-digit code from the email, or open the sign-in link on this device.
                      </p>
                    </div>
                    <Button
                      type="submit"
                      className="login-primary-button h-11 w-full"
                      disabled={busy || code.length !== 6}
                    >
                      <span>Sign in with code</span>
                      <ArrowRight className="size-4" />
                    </Button>
                  </form>
                </>
              ) : (
                <form className="login-form" onSubmit={sendLink}>
                  <div className="grid gap-1.5">
                    <Label htmlFor="login-email">Email</Label>
                    <Input
                      id="login-email"
                      name="email"
                      type="email"
                      autoComplete="email"
                      inputMode="email"
                      placeholder="you@example.com"
                      required
                      className="login-input h-11 rounded-lg"
                    />
                  </div>
                  <Button type="submit" className="login-primary-button h-11 w-full" disabled={busy}>
                    <span>Email me a sign-in link and code</span>
                    <ArrowRight className="size-4" />
                  </Button>
                </form>
              ))}

            {!methods.link && !methods.google && (
              <p className="rounded-xl border border-border/70 bg-muted/35 px-3.5 py-3 text-sm leading-6 text-muted-foreground">
                No sign-in method is set up yet. The site owner needs to finish setup.
              </p>
            )}
          </>
        )}
      </div>

      <p className="login-security">
        <ShieldCheck className="size-3.5 text-primary" />
        <span>One-time link or code · expires in 15 minutes · no password stored</span>
      </p>
    </LoginLayout>
  );
}
