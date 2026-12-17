import { Component, type ReactNode } from "react";
import { Button } from "@/components/ui/button";

/**
 * Route-level error boundary (PRJ-758): a render or lazy-chunk failure
 * shows a retry screen instead of a blank page. A failed chunk load
 * (stale deploy) reloads once via the vite:preloadError handler in
 * main.tsx; this boundary is the backstop.
 */
export class ErrorBoundary extends Component<
  { children: ReactNode },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error) {
    console.error("route error boundary", error);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="mx-auto flex max-w-md flex-col items-center gap-4 p-10 text-center">
        <h1 className="text-lg font-semibold">Something broke on this page</h1>
        <p className="text-sm text-muted-foreground">
          The rest of Projects still works. Reloading usually fixes a stale
          page after a deploy.
        </p>
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => this.setState({ error: null })}>
            Try again
          </Button>
          <Button onClick={() => window.location.reload()}>Reload page</Button>
        </div>
      </div>
    );
  }
}
