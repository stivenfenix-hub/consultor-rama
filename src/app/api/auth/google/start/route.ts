import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { NextRequest } from "next/server";
import { COOKIE_ESTADO, googleConfigurado, iniciarGoogle } from "@/lib/google-auth";
import { COOKIE_DESTINO, destinoSeguro } from "@/lib/destino-login";

export const dynamic = "force-dynamic";

/** Botón "Continuar con Google": manda al usuario a elegir su cuenta. */
export async function GET(req: NextRequest) {
  if (!googleConfigurado()) redirect("/login");
  const { url, cookie } = iniciarGoogle();
  const jar = await cookies();
  const opciones = {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
    maxAge: 600,
  };
  jar.set(COOKIE_ESTADO, cookie, opciones);
  // Página del panel a la que vuelve al terminar con Google.
  const destino = destinoSeguro(req.nextUrl.searchParams.get("next"));
  if (destino) jar.set(COOKIE_DESTINO, destino, opciones);
  else jar.delete(COOKIE_DESTINO);
  redirect(url);
}
