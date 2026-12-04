import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Icon } from "@/components/icon";
import { getCurrentUser } from "@/lib/auth";
import { estadoSic, marcarSicVisto, radicadosSic, tituloSic } from "@/lib/sic";
import { esSocio } from "@/lib/subscription";
import { QuitarSic } from "../piezas";
import { FichasSic } from "./fichas";

export const metadata = { title: "Proceso en la SIC" };
export const dynamic = "force-dynamic";

const fecha = (d: Date | null) =>
  d ? new Date(d).toLocaleDateString("es-CO", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" }) : "—";

/** Un radicado de la SIC, organizado como la ficha de un proceso de la Rama. */
export default async function RadicadoSicPage({ params }: { params: Promise<{ radicado: string }> }) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  // Beta: todavía no se le muestra al socio.
  if (user.role !== "admin" && (await esSocio(user.id))) redirect("/dashboard");
  const { radicado } = await params;
  if (!/^\d{2}-\d{2,7}$/.test(radicado)) notFound();
  const [[r], estado] = await Promise.all([radicadosSic(user.id, radicado), estadoSic()]);
  if (!r) notFound();
  const { apariciones } = r;
  if (apariciones.some((a) => a.nueva)) {
    await marcarSicVisto(user.id, radicado, Math.max(...apariciones.map((a) => a.publicacionId)));
  }

  const partes = apariciones.find((a) => a.demandante);
  const titulo = tituloSic(apariciones);
  const ultima = apariciones[0];

  return (
    <div className="page">
      <div className="page-head wrap">
        <div>
          <Link prefetch={false} href="/dashboard/sic" className="small muted">
            <Icon name="arrowLeft" size={14} /> Procesos en la SIC
          </Link>
          {titulo && <div className="case-titulo case-titulo-grande" style={{ marginTop: 6 }}>{titulo}</div>}
          <h1 className="radicado" style={{ marginTop: 4 }}>{radicado}</h1>
        </div>
        <QuitarSic radicado={radicado} />
      </div>

      <section className="fuente">
        <div className="fuente-head">
          <Icon name="sello" size={18} />
          <span>
            Fuente de la información: <b>Superintendencia de Industria y Comercio</b>
          </span>
        </div>
      </section>

      <FichasSic
        datos={[
          { label: "Entidad", value: "Delegatura para Asuntos Jurisdiccionales de la SIC" },
          { label: "Clase", value: partes?.clase ?? "" },
          { label: "Última novedad", value: ultima ? `${fecha(ultima.fecha)} · ${ultima.titulo}` : "" },
          { label: "Último estado revisado", value: estado?.titulo ? `${estado.titulo} del ${fecha(estado.fecha)}` : "" },
        ].filter((d) => d.value)}
        novedades={apariciones.map((a) => ({
          id: a.id,
          publicacionId: a.publicacionId,
          fecha: fecha(a.fecha),
          titulo: a.titulo,
          detalle: a.detalle,
          oficial: a.url,
          nueva: a.nueva,
        }))}
        partes={[
          { rol: "Demandante", nombre: partes?.demandante ?? "" },
          { rol: "Demandado", nombre: partes?.demandado ?? "" },
        ].filter((p) => p.nombre)}
      />
      <p className="muted small">
        El expediente completo se ve en la{" "}
        <a href="https://consultatramites.sic.gov.co/consulta-externa" target="_blank" rel="noreferrer">Consulta de Trámites</a>{" "}
        de la SIC.
      </p>
    </div>
  );
}
