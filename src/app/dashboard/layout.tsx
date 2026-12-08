import { conteosSoporte, soporteSinLeerUsuario } from "@/lib/soporte";
import Link from "next/link";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { faltaWhatsappGoogle } from "@/lib/google-auth";
import { getCurrentUser } from "@/lib/auth";
import { getSiteSettings } from "@/lib/settings";
import { LOGOS } from "@/lib/marca";
import { boldConfigurado, getSuscripcion, ofertaRelampago, tieneAcceso } from "@/lib/subscription";
import { FlashOffer } from "@/components/flash-offer";
import { NavProgress } from "@/components/nav-progress";
import { logoutAction } from "@/app/actions";
import { AppShell } from "./sidebar";
import { getWhatsapp } from "@/lib/accounts";
import { getWaActuaciones } from "@/lib/whatsapp";
import { motivosSospecha } from "@/lib/sospechoso";
import { cargaParaAviso } from "@/lib/sync";
import { prisma } from "@/lib/db";

// Con el acceso vencido solo se puede abrir la página de pago.
const PAGINA_PAGO = "/dashboard/suscripcion";

export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await getCurrentUser();
  if (!user) {
    // Sesión vencida o inválida: al login, y al ingresar vuelve a esta página.
    const hh = await headers();
    const { loginCon } = await import("@/lib/destino-login");
    redirect(loginCon((hh.get("x-pathname") ?? "") + (hh.get("x-search") ?? "")));
  }
  const [settings, sub, h, sinWhatsapp, whatsapp, waActuaciones, carga] = await Promise.all([
    getSiteSettings(),
    getSuscripcion(user.id),
    headers(),
    faltaWhatsappGoogle(user.id),
    getWhatsapp(user.id),
    getWaActuaciones(user.id),
    cargaParaAviso(user.id).catch(() => null),
  ]);
  // Último acceso = última actividad (máx. una escritura por hora). Antes solo
  // se anotaba al escribir la contraseña, y quien se registra entra directo.
  if (!user.lastLoginAt || Date.now() - new Date(user.lastLoginAt).getTime() > 60 * 60_000) {
    await prisma.user
      .update({ where: { id: user.id }, data: { lastLoginAt: new Date() } })
      .catch(() => {});
  }

  // Cuenta creada con Google: el WhatsApp es obligatorio antes de entrar.
  if (sinWhatsapp) redirect("/completar-registro");
  const pathname = h.get("x-pathname") ?? "";
  const vencida = !tieneAcceso(sub);
  // Con el acceso vencido solo puede pagar o escribir a soporte.
  if (vencida && !pathname.startsWith(PAGINA_PAGO) && !pathname.startsWith("/dashboard/soporte")) {
    redirect(PAGINA_PAGO);
  }
  const [soporteSinLeer, soportePorResponder] = await Promise.all([
    user.role === "admin" ? 0 : soporteSinLeerUsuario(user.id),
    user.role === "admin" ? conteosSoporte().then((c) => c.sinLeer) : 0,
  ]);

  // Oferta relámpago del día 15 (reemplaza el aviso de días de prueba).
  const oferta =
    boldConfigurado() && !pathname.startsWith(PAGINA_PAGO)
      ? await ofertaRelampago(user.id, sub)
      : null;

  // Aviso arriba: días de prueba restantes o plan por vencer.
  let aviso: React.ReactNode = null;
  if (oferta) {
    aviso = null;
  } else if (!pathname.startsWith("/dashboard/suscripcion")) {
    if (sub.estado === "prueba") {
      aviso = (
        <>
          Prueba gratis: te quedan <b>{sub.diasRestantes} día(s)</b>.{" "}
          <Link prefetch={false} href="/dashboard/suscripcion">Suscribirme</Link>
        </>
      );
    } else if (sub.estado === "activa" && sub.diasRestantes <= 5) {
      aviso = (
        <>
          Tu plan vence en <b>{sub.diasRestantes} día(s)</b>.{" "}
          <Link prefetch={false} href="/dashboard/suscripcion">Renovar</Link>
        </>
      );
    }
  }

  // Registro con datos de relleno: se le avisa (el root decide si lo elimina).
  let sospechoso: { nombreMal: boolean; correoMal: boolean } | null = null;
  if (user.role !== "admin" && motivosSospecha(user).length > 0) {
    sospechoso = {
      nombreMal: motivosSospecha({ ...user, email: "valido@ejemplo.com" }).length > 0,
      correoMal: motivosSospecha({ email: user.email }).length > 0,
    };
  }

  return (
    <AppShell
      userLabel={user.name ?? user.email}
      logoUrl={LOGOS.plataforma}
      byLogoUrl={LOGOS.by}
      byUrl={settings.byUrl}
      isAdmin={user.role === "admin"}
      portalSocios={user.role === "admin" || sub.estado === "socio"}
      soloPago={vencida}
      pedirWhatsapp={user.role !== "admin" && waActuaciones === null ? whatsapp : null}
      sospechoso={sospechoso}
      carga={carga}
      soporteSinLeer={soporteSinLeer}
      soportePorResponder={soportePorResponder}
      logoutAction={logoutAction}
    >
      <NavProgress />
      {oferta && (
        <FlashOffer
          precio={oferta.precio}
          ahorro={oferta.ahorro}
          diasUsados={oferta.diasUsados}
          diasRestantes={oferta.diasRestantes}
        />
      )}
      {aviso && <div className="sub-banner">{aviso}</div>}
      {children}
    </AppShell>
  );
}
