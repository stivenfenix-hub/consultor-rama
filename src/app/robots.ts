import type { MetadataRoute } from "next";

const APP_URL = process.env.APP_URL ?? "https://app.estradox.com";

/** Google solo debe ver las páginas públicas; el panel, la API y los enlaces privados, no. */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: ["/dashboard", "/api/", "/firmar/", "/verificar/", "/reset", "/verify", "/completar-registro", "/campanas/"],
    },
    sitemap: `${APP_URL}/sitemap.xml`,
  };
}
