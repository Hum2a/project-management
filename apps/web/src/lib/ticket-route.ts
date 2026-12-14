/** Display ids contain `/` and `#`. Cloudflare's asset host redirects `%2F` to a real slash. */
export function ticketIdFromPathname(pathname: string): string {
  const marker = "/issues/";
  const index = pathname.indexOf(marker);
  if (index === -1) return "";
  const rest = pathname.slice(index + marker.length);
  if (!rest) return "";
  try {
    return decodeURIComponent(rest);
  } catch {
    return rest;
  }
}
