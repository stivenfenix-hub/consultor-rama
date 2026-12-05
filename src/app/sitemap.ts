import type { MetadataRoute } from "next";

const APP_URL = process.env.APP_URL ?? "https://app.estradox.com";

/** Páginas públicas de app.estradox.com (la landing vive en estradox.com). */
export default function sitemap(): MetadataRoute.Sitemap {
  return ["/login", "/register", "/firma-electronica", "/terminos", "/privacidad"].map((p) => ({ url: `${APP_URL}${p}` }));
}
