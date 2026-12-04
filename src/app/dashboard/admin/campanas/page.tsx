import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import {
  ASUNTO_CORREO_FIRMA,
  ASUNTO_CORREO_SIC,
  CAMPANA_SIC,
  CORREOS_CAMPANA_DIA,
  PLANTILLA_CORREO_FIRMA,
  PLANTILLA_WA_FIRMA,
  PLANTILLA_WA_SIC,
  destinatariosFirma,
  destinatariosSic,
  plantillaCorreoSic,
  resumenCorreos,
  resumenWhatsappSic,
} from "@/lib/campanas";
import { getPlan } from "@/lib/subscription";
import { estadoWhatsapp } from "@/lib/whatsapp";
import { CampanaFirma } from "./campana";

export const metadata = { title: "Campañas" };
export const dynamic = "force-dynamic";

/** Root: campañas por WhatsApp y correo que salen de a poco durante el día. */
export default async function Campanas({ searchParams }: { searchParams: Promise<{ c?: string }> }) {
  const admin = await getCurrentUser();
  if (admin?.role !== "admin") redirect("/dashboard");
  if ((await searchParams).c === "sic") return <CampanaSic />;
  const [{ lista, yaUsaron }, wa, correos] = await Promise.all([
    destinatariosFirma(),
    estadoWhatsapp().catch(() => []),
    resumenCorreos(),
  ]);
  const comercial = wa.find((e) => e.cuenta === "comercial");

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Campañas</h1>
          <p className="muted small" style={{ margin: 0 }}>
            Mensajes a grupos de abogados por WhatsApp y correo. No salen todos de una vez: se envían de a poco durante
            el día para no saturar ni parecer spam.
          </p>
        </div>
      </div>
      <Pestanas activa="firma" />

      <div className="card">
        <h2 style={{ marginTop: 0 }}>🎁 Firma electrónica gratis</h2>
        <p className="small" style={{ marginTop: 0 }}>
          Para los abogados con <b>al menos 1 proceso</b> que todavía <b>no han enviado ningún documento a firmar</b>{" "}
          (justo los que tienen la primera firma gratis). Hay <b>{lista.length}</b>; otros {yaUsaron} ya usaron la firma y
          no aparecen.
        </p>
        <div className="row wrap small" style={{ gap: 14 }}>
          <span>
            📱 WhatsApp comercial:{" "}
            {comercial?.numero ? (
              <b>
                {comercial.pendientes ?? 0} en cola · máx. {comercial.maxDia}/día
              </b>
            ) : (
              <span className="error">
                no vinculado (<Link prefetch={false} href="/dashboard/admin/whatsapp">vincular</Link>)
              </span>
            )}
          </span>
          <span>
            📧 Correos: <b>{correos.pendientes} en cola</b> · {correos.hoy} enviados hoy (máx. {CORREOS_CAMPANA_DIA}/día) ·{" "}
            {correos.enviados} en total{correos.fallidos ? ` · ${correos.fallidos} fallidos` : ""}
          </span>
        </div>
      </div>

      <CampanaFirma
        waVinculado={!!comercial?.numero}
        plantillas={{
          whatsapp: PLANTILLA_WA_FIRMA,
          asunto: ASUNTO_CORREO_FIRMA,
          correo: PLANTILLA_CORREO_FIRMA,
          notiTitulo: "🎁 Tu primera firma electrónica es gratis",
          notiCuerpo:
            "Tu cliente firma poderes y contratos desde el celular, sin notaría. Envía tu primer documento sin pagar nada.",
        }}
        usuarios={lista.map((u) => ({
          id: u.id,
          nombre: u.nombre,
          email: u.email,
          telefono: u.telefono,
          procesos: u.procesos,
          ultimoWa: u.ultimoWa ? new Date(u.ultimoWa).toISOString() : null,
          ultimoCorreo: u.ultimoCorreo ? new Date(u.ultimoCorreo).toISOString() : null,
        }))}
      />
    </div>
  );
}

function Pestanas({ activa }: { activa: "firma" | "sic" }) {
  return (
    <nav className="tabbar" style={{ marginBottom: 12 }}>
      <Link prefetch={false} href="/dashboard/admin/campanas" className={`tab ${activa === "firma" ? "active" : ""}`}>
        🎁 Firma gratis
      </Link>
      <Link prefetch={false} href="/dashboard/admin/campanas?c=sic" className={`tab ${activa === "sic" ? "active" : ""}`}>
        Procesos en la SIC
      </Link>
    </nav>
  );
}

/** Anuncio de la SIC a todos los abogados, menos el socio. */
async function CampanaSic() {
  const [lista, correos, plan, wa, estadoWa] = await Promise.all([
    destinatariosSic(),
    resumenCorreos(CAMPANA_SIC),
    getPlan(),
    resumenWhatsappSic(),
    estadoWhatsapp().catch(() => []),
  ]);
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Campañas</h1>
          <p className="muted small" style={{ margin: 0 }}>
            Los WhatsApp y correos salen de a poco durante el día para no saturar ni parecer spam.
          </p>
        </div>
      </div>
      <Pestanas activa="sic" />
      <div className="card">
        <h2 style={{ marginTop: 0 }}>Procesos en la SIC</h2>
        <p className="small" style={{ marginTop: 0 }}>
          Anuncia la vigilancia de la SIC a los <b>{lista.length}</b> abogados activos. El socio queda por fuera.
        </p>
        <div className="small">
          📧 Correos: <b>{correos.pendientes} en cola</b> · {correos.enviados} enviados
          {correos.fallidos ? ` · ${correos.fallidos} fallidos` : ""}
        </div>
        <div className="small">
          📱 WhatsApp comercial: <b>{wa.cola} en cola</b> · {wa.enviados} enviados
          {wa.fallidos ? ` · ${wa.fallidos} fallidos` : ""}
        </div>
      </div>
      <CampanaFirma
        key="sic"
        sic
        waVinculado={!!estadoWa.find((e) => e.cuenta === "comercial")?.numero}
        plantillas={{
          whatsapp: PLANTILLA_WA_SIC,
          asunto: ASUNTO_CORREO_SIC,
          correo: plantillaCorreoSic(plan.precioSic),
          notiTitulo: "Nuevo: vigilamos tus procesos en la SIC",
          notiCuerpo: "Agrega el radicado y te avisamos cuando la SIC publique algo de tu proceso.",
        }}
        usuarios={lista.map((u) => ({
          id: u.id,
          nombre: u.nombre,
          email: u.email,
          telefono: u.telefono,
          procesos: u.procesos,
          ultimoWa: u.ultimoWa ? new Date(u.ultimoWa).toISOString() : null,
          ultimoCorreo: u.ultimoCorreo ? new Date(u.ultimoCorreo).toISOString() : null,
        }))}
      />
    </div>
  );
}
