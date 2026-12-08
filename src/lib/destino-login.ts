/**
 * A dónde volver después de ingresar (8 dic 2026): quien abre un enlace del
 * panel sin sesión (p. ej. /dashboard/suscripcion desde un WhatsApp de cobro)
 * pasa por /login?next=… y, al ingresar, llega a esa página y no al inicio.
 *
 * Solo se aceptan rutas internas del panel: nada de otros dominios ("//x.com",
 * "https://…") ni barras invertidas, para que nadie use el login como redirector.
 */
export const COOKIE_DESTINO = "login_next";

export function destinoSeguro(next: string | null | undefined): string | null {
  const d = (next ?? "").trim();
  if (!d || d.length > 300) return null;
  if (!/^\/dashboard(?:[/?#]|$)/.test(d)) return null;
  if (d.includes("\\") || d.includes("//")) return null;
  return d;
}

/** /login con el destino (si es válido). */
export function loginCon(next: string | null | undefined) {
  const d = destinoSeguro(next);
  return d ? `/login?next=${encodeURIComponent(d)}` : "/login";
}
