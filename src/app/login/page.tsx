import { redirect } from "next/navigation";
import { getCurrentUser, homePath } from "@/lib/auth";
import { getSiteSettings } from "@/lib/settings";
import { LOGOS } from "@/lib/marca";
import { BrandLogo } from "@/components/brand-logo";
import { LoginForm } from "./login-form";
import { GoogleButton } from "@/components/google-button";
import { MSG_CUENTA_DESACTIVADA } from "@/lib/cuenta-desactivada";
import { destinoSeguro } from "@/lib/destino-login";

// /login?google=cancelado y demás variantes son la misma página para Google.
export const metadata = { title: "Ingresar · Estradox", alternates: { canonical: "/login" } };

const ERROR_GOOGLE: Record<string, string> = {
  error: "No pudimos ingresar con Google. Intenta de nuevo o usa tu correo y contraseña.",
  cancelado: "Se canceló el ingreso con Google.",
  desactivada: MSG_CUENTA_DESACTIVADA,
};

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ google?: string; next?: string }>;
}) {
  const { google, next } = await searchParams;
  // Página del panel que pidió antes de ingresar (p. ej. /dashboard/suscripcion).
  const destino = destinoSeguro(next);
  const user = await getCurrentUser();
  if (user) redirect(destino ?? homePath(user.role));
  const s = await getSiteSettings();

  return (
    <div className="container">
      <div className="center">
        <div className="card">
          <div style={{ display: "flex", justifyContent: "center" }}>
            <BrandLogo size="lg" />
          </div>
          <p
            className="muted small"
            style={{ marginTop: 10, textAlign: "center" }}
          >
            Ingresa a tu cuenta para seguir tus procesos judiciales.
          </p>
          {google && ERROR_GOOGLE[google] && (
            <div className="error" style={{ marginTop: 12 }}>{ERROR_GOOGLE[google]}</div>
          )}
          <GoogleButton separador="o ingresa con tu correo" next={destino} />
          <LoginForm next={destino} />
          <div className="login-by">
            <span>By</span>
            <a href={s.byUrl} target="_blank" rel="noopener noreferrer">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img className="by-blanco" src={LOGOS.by} alt="Volmox" />
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img className="by-oscuro" src={LOGOS.byOscuro} alt="Volmox" />
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}
