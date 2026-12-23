// Pure, so it can be unit-tested without the database.

const IPV4 = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const HEX_GROUP = /^[0-9a-f]{1,4}$/;

/**
 * The part of a client IP that rate limits are keyed on.
 *
 * IPv4: the whole address. IPv6: only the first 64 bits, the network prefix.
 * One customer of an ISP or a cloud host is normally handed a whole /64
 * (2^64 addresses), so keying on the full address let one machine give every
 * request a fresh address and never hit a per-IP limit — e.g. guessing PINs.
 *
 * Handles `::` shorthand, leading zeros, upper case, a zone (`%eth0`), an
 * embedded IPv4 tail (`64:ff9b::1.2.3.4`) and IPv4-mapped addresses
 * (`::ffff:1.2.3.4`, keyed as the IPv4 address it carries). Anything that
 * doesn't parse comes back unchanged: it still gets a bucket of its own.
 */
export function ipRateLimitKey(ip: string): string {
  if (!ip.includes(":")) return ip;
  const groups = expandIpv6(ip.trim().toLowerCase().split("%")[0]);
  if (!groups) return ip;

  const last = groups[7];
  if (IPV4.test(last) && groups.slice(0, 5).every((g) => g === "0") && groups[5] === "ffff") {
    return last;
  }
  return `${groups.slice(0, 4).join(":")}::/64`;
}

/**
 * Eight groups without leading zeros, or null. An embedded IPv4 tail stays
 * as one string in the last slot (it fills groups 7–8, so slot 6 is padding);
 * it can't reach the /64 prefix.
 */
function expandIpv6(addr: string): string[] | null {
  const halves = addr.split("::");
  if (halves.length > 2) return null;
  // The IPv4 tail can only end the address: the part after `::`, or the
  // whole thing when there's no `::`.
  const head = parseGroups(halves[0], halves.length === 1);
  const tail = halves.length === 2 ? parseGroups(halves[1], true) : [];
  if (!head || !tail) return null;

  const width = (gs: string[]) => gs.reduce((n, g) => n + (IPV4.test(g) ? 2 : 1), 0);
  const used = width(head) + width(tail);
  let groups: string[];
  if (halves.length === 2) {
    if (used > 7) return null;
    groups = [...head, ...Array<string>(8 - used).fill("0"), ...tail];
  } else {
    if (used !== 8) return null;
    groups = head;
  }
  // Pad an IPv4 tail to two slots, so it sits at index 7.
  const v4 = groups.findIndex((g) => IPV4.test(g));
  if (v4 !== -1) groups.splice(v4, 0, "");
  return groups.length === 8 ? groups : null;
}

function parseGroups(part: string, ipv4TailAllowed: boolean): string[] | null {
  if (part === "") return [];
  const out: string[] = [];
  const groups = part.split(":");
  for (let i = 0; i < groups.length; i++) {
    const g = groups[i];
    if (HEX_GROUP.test(g)) out.push(parseInt(g, 16).toString(16));
    else if (ipv4TailAllowed && i === groups.length - 1 && IPV4.test(g)) out.push(g);
    else return null;
  }
  return out;
}
