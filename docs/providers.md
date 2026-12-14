# Adding a ticket provider

The archive stores every tracker behind one changeset. Linear and GitHub are the first two. A future in-house tracker (HiveMind), Jira, or anything else is a class that implements `TicketProvider` in `packages/core`.

## Source rows

`sources` holds one sync target:

| Column | Meaning |
| --- | --- |
| `id` | Stable id, e.g. `linear` or `github:Hum2a/kart-party` |
| `kind` | `linear`, `github`, `hivemind`, … |
| `name` | Label shown on the Sources page |
| `config` | Non-secret settings (owner, repo, archived) |
| `sync_state` | Resumable cursor (`backfill`, `incremental`, `since`) |

Every ticket, comment, event, label, user, and project row stores `source_id`, `source_kind`, and the platform's `external_id`. The human id is `display_id`:

- `linear:MUD-134` (the original Linear workspace)
- `linear:lifesmart:ENG-15` (another Linear workspace; the slug keeps team keys from colliding)
- `github:Hum2a/kart-party#42`

The original API object is kept in `raw` (jsonb) as well as the normalized columns. New fields can be read from `raw` before a migration promotes them.

## Interface

```ts
interface TicketProvider {
  kind: string;
  fetchBackfillPage(input: ProviderInput): Promise<ProviderPage>;
  fetchIncremental(input: ProviderInput): Promise<ProviderPage>;
  verifyWebhook(rawBody: string, headers: HeaderBag, secret: string): Promise<boolean>;
  handleWebhook(rawBody: string, headers: HeaderBag, input: ProviderInput): Promise<ChangeSet>;
}
```

A page is one Worker-sized slice. Return the next cursor even when `done` is false. On HTTP 429 or a secondary rate limit, return the same cursor with `paused: true` and `pauseMs`. The 15-minute cron continues it.

`ChangeSet` is the unified model. Map titles, states, comments, and events into it, and put the untouched payload on `raw`. Cross-source links go in `ticketLinks` (`closes`, `references`, `implements`, `mirror`).

Register the provider:

```ts
import { registerProvider } from "@pm/core";

registerProvider(hiveMindProvider);
```

The worker loop does not special-case kinds. It loads `sources`, calls `providerFor(kind)`, and writes the changeset.

## HiveMind example

HiveMind is not shipped. This is the shape a provider would take if the team tracker lived in-house.

```ts
import { emptyChangeSet, linearDisplayId, type TicketProvider } from "@pm/core";

export const hiveMindProvider: TicketProvider = {
  kind: "hivemind",
  async fetchBackfillPage({ source, cursor, credentials, fetchImpl }) {
    const page = Number((cursor as { page?: number } | null)?.page ?? 1);
    const response = await (fetchImpl ?? fetch)(`${source.config.baseUrl}/tickets?page=${page}`, {
      headers: { authorization: `Bearer ${credentials.token}` },
    });
    const body = await response.json();
    const change = emptyChangeSet();
    for (const ticket of body.tickets ?? []) {
      change.issues.push({
        id: `hivemind:${ticket.key}`,
        identifier: ticket.key,
        displayId: `hivemind:${ticket.key}`,
        title: ticket.title,
        description: ticket.body,
        sourceId: source.id,
        sourceKind: "hivemind",
        externalId: String(ticket.id),
        kind: "issue",
        raw: ticket,
        // …state, timestamps, labels. Nulls are filled by the archive defaults.
      } as never);
    }
    const done = page >= (body.pages ?? page);
    return {
      change,
      cursor: { page: done ? page : page + 1 },
      done,
      paused: response.status === 429,
      pauseMs: response.status === 429 ? 60_000 : 0,
      requests: 1,
    };
  },
  async fetchIncremental(input) {
    // Same mapping, with ?updatedSince= from the stored cursor.
    return this.fetchBackfillPage(input);
  },
  async verifyWebhook(rawBody, headers, secret) {
    // HMAC of the raw body, same idea as GitHub's X-Hub-Signature-256.
    return secret.length > 0 && headers.get("x-hivemind-signature") != null && rawBody.length > 0;
  },
  async handleWebhook(rawBody) {
    const change = emptyChangeSet();
    const body = JSON.parse(rawBody);
    // Map body.ticket into change.issues and keep body on raw.
    void body;
    void linearDisplayId;
    return change;
  },
};
```

Wire a source row (`id: hivemind`, `kind: hivemind`) and a secret for the webhook. The Sources page, source filter, and stats pick it up because they group on `source_kind`.

Mirror duplicates (a GitHub issue labelled `linear-pending` that matches a Linear issue by title, identifier, or Linear URL) are stored as `mirror` links. The GitHub side gets `counts_in_stats = false`, so overview and agent totals count the work once.

## GitHub limits

`GITHUB_TOKEN` can be a fine-grained token. These calls are best-effort and are skipped or stored as `unavailable` when the token cannot read them:

- Projects v2 field values (`projectItems`) need the Projects permission. The provider retries without that selection and sets `projectsUnavailable` for the rest of the run.
- Commit status (`GET /commits/{sha}/status`) and check runs need the Commit statuses / Checks permission. `ci_status` becomes `unavailable` on 403 or 404.
- Issue types, parent issues, and sub-issues come from GitHub's GraphQL `issue` object. They are absent when the token cannot read repository issues.
- Archived repos are included when the token can list them. The team row's `raw.archived` flag is what the Sources page shows.
- Reactions on a comment are the summary object GitHub returns on the comment. Per-user reaction lists are not fetched for every comment, because that blows the Worker subrequest budget.
- `closingIssuesReferences` is read from GraphQL when the token can see the pull request. Closing keywords, timeline events, and commit messages are the REST fallback.
