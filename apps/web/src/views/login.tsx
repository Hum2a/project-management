import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Navigate, useLocation } from "react-router";
import { parseMagicFragment, safeNext, type SignInMethods } from "@pm/core";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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

function Frame({ children }: { children: React.ReactNode }) {
  return (
    <main className="flex min-h-svh items-center justify-center bg-background px-4 py-12">
      <section className="w-full max-w-sm space-y-6 rounded-xl border border-border bg-card p-6 shadow-sm">
        <header className="space-y-1">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Projects</p>
          <h1 className="text-xl font-semibold">Sign in</h1>
        </header>
        {children}
      </section>
    </main>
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
      <Frame>
        <p>
          You are signed in as <strong>{session.user.email}</strong>, but this address does not belong to an account
          yet. Ask the person who invited you to send the invitation again.
        </p>
        <Button variant="outline" className="w-full" onClick={() => void fetch("/api/auth/logout", { method: "POST" }).then(reload)}>
          Sign out
        </Button>
      </Frame>
    );
  }

  if (magic) {
    return (
      <Frame>
        <p className="text-sm text-muted-foreground">Finish signing in on this device.</p>
        {problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}
        <Button
          className="w-full"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              await post("/api/auth/magic", { token: magic.token });
              await reload();
            })
          }
        >
          Continue
        </Button>
      </Frame>
    );
  }

  const sendLink = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const email = String(new FormData(event.currentTarget).get("email") ?? "").trim();
    void run(async () => {
      await post("/api/auth/link", { email, next });
      setSentTo(email);
    });
  };

  return (
    <Frame>
      <p className="text-sm text-muted-foreground">Projects is invite-only. Use the email address your invitation was sent to.</p>
      {failed && (
        <p role="alert" className="text-sm text-destructive">
          That sign-in did not finish. The link may have expired or already been used, or the address is not invited.
        </p>
      )}
      {problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}
      {methods === null ? (
        <PageSkeleton />
      ) : (
        <div className="space-y-4">
          {methods.google && (
            <Button
              type="button"
              variant="outline"
              className="w-full"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  const { url } = await post<{ url: string }>("/api/auth/google", { next });
                  window.location.assign(url);
                })
              }
            >
              Continue with Google
            </Button>
          )}
          {methods.link &&
            (sentTo ? (
              <p role="status" className="text-sm">
                If <strong>{sentTo}</strong> is invited, a sign-in link is on its way. It works once, for 15 minutes.{" "}
                <button type="button" className="underline" onClick={() => setSentTo("")}>
                  Use another address
                </button>
              </p>
            ) : (
              <form className="space-y-3" onSubmit={sendLink}>
                <div className="space-y-1.5">
                  <Label htmlFor="login-email">Email</Label>
                  <Input id="login-email" name="email" type="email" autoComplete="email" required />
                </div>
                <Button type="submit" className="w-full" disabled={busy}>
                  Email me a sign-in link
                </Button>
              </form>
            ))}
          {!methods.link && !methods.google && (
            <p className="text-sm">No sign-in method is set up yet. The site owner needs to finish setup.</p>
          )}
        </div>
      )}
    </Frame>
  );
}
