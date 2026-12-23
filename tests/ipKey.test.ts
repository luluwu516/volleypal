import { describe, expect, it } from "vitest";
import { ipRateLimitKey } from "@/lib/ipKey";

describe("ipRateLimitKey", () => {
  it("keeps IPv4 whole", () => {
    expect(ipRateLimitKey("203.0.113.7")).toBe("203.0.113.7");
  });

  it("keys IPv6 on the /64 prefix", () => {
    expect(ipRateLimitKey("2001:db8:1:2:3:4:5:6")).toBe("2001:db8:1:2::/64");
  });

  it("puts every address of one /64 in one bucket", () => {
    const a = ipRateLimitKey("2001:db8:aa:bb::1");
    const b = ipRateLimitKey("2001:db8:aa:bb:ffff:ffff:ffff:fffe");
    const c = ipRateLimitKey("2001:DB8:00AA:0bb:0:0:0:9");
    expect(a).toBe("2001:db8:aa:bb::/64");
    expect(b).toBe(a);
    expect(c).toBe(a);
  });

  it("keeps neighbouring /64s apart", () => {
    expect(ipRateLimitKey("2001:db8:aa:bc::1")).not.toBe(ipRateLimitKey("2001:db8:aa:bb::1"));
  });

  it("expands :: wherever it sits", () => {
    expect(ipRateLimitKey("2001:db8::1")).toBe("2001:db8:0:0::/64");
    expect(ipRateLimitKey("::1")).toBe("0:0:0:0::/64");
    expect(ipRateLimitKey("::")).toBe("0:0:0:0::/64");
    expect(ipRateLimitKey("fe80::")).toBe("fe80:0:0:0::/64");
    expect(ipRateLimitKey("2001:db8:1::5:6:7:8")).toBe("2001:db8:1:0::/64");
    expect(ipRateLimitKey("2001:db8:1:2:3::")).toBe("2001:db8:1:2::/64");
  });

  it("drops a zone", () => {
    expect(ipRateLimitKey("fe80::1%eth0")).toBe("fe80:0:0:0::/64");
  });

  it("handles an embedded IPv4 tail", () => {
    expect(ipRateLimitKey("64:ff9b::192.0.2.33")).toBe("64:ff9b:0:0::/64");
    expect(ipRateLimitKey("2001:db8:1:2:3:4:192.0.2.33")).toBe("2001:db8:1:2::/64");
  });

  it("keys IPv4-mapped addresses as the IPv4 address", () => {
    expect(ipRateLimitKey("::ffff:203.0.113.7")).toBe("203.0.113.7");
    expect(ipRateLimitKey("0:0:0:0:0:ffff:203.0.113.7")).toBe("203.0.113.7");
  });

  it("returns what it can't parse unchanged", () => {
    for (const bad of ["unknown", "1::2::3", "2001:db8:1:2:3:4:5:6:7", "2001:db8:1:2:3:4:5", "gggg::1", "1:2:3:4:5:6:7::8", "1.2.3.4::1"]) {
      expect(ipRateLimitKey(bad)).toBe(bad);
    }
  });
});
