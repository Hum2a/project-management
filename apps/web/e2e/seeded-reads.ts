// Verify these reads against the seeded Worker, including routes without
// canned layout responses. :id is the last segment of the page URL.
export const seededReads: Record<string, string[]> = {
  "/agents/muse": ["/api/agents/:id/standup"],
  "/projects/sample:project:atlas": ["/api/projects/:id/summary"],
  "/flow": ["/api/cycle-time", "/api/velocity"],
  "/digests": ["/api/digests"],
  "/digests/2026-06-01": ["/api/digests/:id"],
  "/documents/qa-missing-document": ["/api/documents/:id"],
  "/replay": ["/api/history/completions"],
  "/analytics": ["/api/insights"],
  "/api-docs": ["/api/openapi.json"],
  "/pending": ["/api/pending"],
  "/recap/2026": ["/api/recap/:id"],
  "/sources": ["/api/repo-maps", "/api/sources"],
  "/swarm": ["/api/swarm/projects", "/api/swarm/overview"],
};
