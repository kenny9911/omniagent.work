import type { MetadataRoute } from "next";

export default function robots(): MetadataRoute.Robots {
  const baseUrl = process.env.APP_URL ?? "https://omniagent.work";
  return {
    rules: { userAgent: "*", allow: "/", disallow: ["/api/", "/*/app/"] },
    sitemap: `${baseUrl}/sitemap.xml`,
  };
}
