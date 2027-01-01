import { NextRequest, NextResponse } from "next/server";
import { loginCon } from "@/lib/destino-login";

// Pasa la ruta actual a los layouts del servidor (x-pathname), que la usan
// para saber qué páginas se muestran aunque la suscripción esté vencida.
export function middleware(req: NextRequest) {
  // Sin sesión: al login, recordando la página pedida para volver a ella al ingresar.
  // (Si la cookie existe pero no es válida, el layout del panel hace lo mismo.)
  if (!req.cookies.get("session")?.value) {
    const url = req.nextUrl.clone();
    const destino = loginCon(req.nextUrl.pathname + req.nextUrl.search);
    const [ruta, query] = destino.split("?");
    url.pathname = ruta;
    url.search = query ? `?${query}` : "";
    return NextResponse.redirect(url);
  }
  const headers = new Headers(req.headers);
  headers.set("x-pathname", req.nextUrl.pathname);
  headers.set("x-search", req.nextUrl.search);
  const res = NextResponse.next({ request: { headers } });
  // Sesión que no vence mientras se use: cada visita (GET, no acciones como cerrar
  // sesión) vuelve a dar 400 días a la cookie. Solo se cierra a mano.
  if (req.method === "GET" && !req.headers.get("next-action")) {
    res.cookies.set("session", req.cookies.get("session")!.value, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 60 * 24 * 400,
    });
  }
  return res;
}

export const config = { matcher: ["/dashboard/:path*"] };
