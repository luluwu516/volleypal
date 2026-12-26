import { describe, expect, it } from "vitest";
import { ogImageSrc, siteUrl } from "@/lib/ogImage";

describe("ogImageSrc: the URL changes whenever the image would", () => {
  it("changes with the theme color and with the logo", () => {
    const base = ogImageSrc("orange", 1000);
    expect(ogImageSrc("orange", 1000)).toBe(base);
    expect(ogImageSrc("blue", 1000)).not.toBe(base);
    expect(ogImageSrc("orange", 2000)).not.toBe(base);
    expect(ogImageSrc("orange", null)).not.toBe(base);
  });

  it("no tournament or an unknown color is the default theme", () => {
    expect(ogImageSrc(undefined, null)).toBe(ogImageSrc("orange", null));
    expect(ogImageSrc("&x=<script>", null)).toBe(ogImageSrc("orange", null));
  });
});

describe("siteUrl", () => {
  it("is the production domain on Vercel, https", () => {
    expect(siteUrl({ VERCEL_PROJECT_PRODUCTION_URL: "cup.example.com" }).href).toBe("https://cup.example.com/");
  });
  it("is localhost anywhere else", () => {
    expect(siteUrl({}).href).toBe("http://localhost:3000/");
    expect(siteUrl({ PORT: "3123" }).href).toBe("http://localhost:3123/");
  });
});
