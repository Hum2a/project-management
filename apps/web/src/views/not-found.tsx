import { Link } from "react-router";
import { Page } from "@/components/page";
import { Button } from "@/components/ui/button";

export function NotFoundPage() {
  return (
    <Page title="Page not found" description="This address doesn’t match a Projects page.">
      <div className="flex flex-wrap gap-2">
        <Button asChild><Link to="/">Go to overview</Link></Button>
        <Button variant="outline" asChild><Link to="/search">Search Projects</Link></Button>
      </div>
    </Page>
  );
}
