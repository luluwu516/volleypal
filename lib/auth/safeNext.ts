// Pure, so the login form can use it and tests can pin it down.

const FALLBACK = "/admin";
const PROBE = "http://same.invalid";

/**
 * Where to go after logging in. `next` comes from the URL, so anyone can
 * send an admin a login link with `?next=https://elsewhere/`; following it
 * would land a freshly logged-in admin on a look-alike page asking for the
 * PIN again. Only same-site paths are followed: one leading `/`, not `//` or
 * `/\` (browsers read both as "another host").
 *
 * The prefix test alone isn't enough: URL parsing drops tabs and newlines
 * first, so "/<tab>/evil.example" passes it and still means
 * "//evil.example". Resolving against a placeholder origin and requiring the
 * origin to survive catches that and anything else the parser treats as a
 * host.
 */
export function safeNext(raw: string | null | undefined): string {
  if (!raw || !/^\/(?![/\\])/.test(raw)) return FALLBACK;
  try {
    const u = new URL(raw, PROBE);
    if (u.origin !== PROBE) return FALLBACK;
    return u.pathname + u.search + u.hash;
  } catch {
    return FALLBACK;
  }
}
