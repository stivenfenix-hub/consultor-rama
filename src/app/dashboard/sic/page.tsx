import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { estadoSic, marcarSicVisto, radicadosSic } from "@/lib/sic";
import { esSocio } from "@/lib/subscription";
import { AgregarSic, QuitarSic } from "./piezas";

export const metadata = { title: "Procesos en la SIC" };
export const dynamic = "force-dynamic";

const fecha = (d: Date | null) =>
  d ? new Date(d).toLocaleDateString("es-CO", { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" }) : "—";

/** Radicados ante la SIC y lo que se ha publicado de cada uno (estados y fijaciones en lista). */
export default async function SicPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  // Beta: todavía no se le muestra al socio.
  if (user.role !== "admin" && (await esSocio(user.id))) redirect("/dashboard");
  const [radicados, estado] = await Promise.all([radicadosSic(user.id), estadoSic()]);
  const ultima = Math.max(0, ...radicados.flatMap((r) => r.apariciones.map((a) => a.publicacionId)));
  if (ultima) await marcarSicVisto(user.id, ultima);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Procesos en la SIC</h1>
          <p className="muted small" style={{ margin: 0 }}>
            Vigilamos tus procesos de protección al consumidor, competencia desleal y propiedad industrial en los
            estados y fijaciones en lista que publica la Superintendencia de Industria y Comercio. Si sale alguno, te
            avisamos en el resumen de la mañana.
          </p>
        </div>
      </div>

      <div className="card">
        <AgregarSic />
        {estado?.titulo && (
          <p className="muted small" style={{ margin: "12px 0 0" }}>
            Último estado revisado: <b>{estado.titulo}</b> del {fecha(estado.fecha)}.
          </p>
        )}
        {user.role === "admin" && estado?.ultimoError && (
          <p className="error small" style={{ margin: "6px 0 0" }}>Solo root · último error: {estado.ultimoError}</p>
        )}
      </div>

      <div className="card">
        <h2 style={{ marginTop: 0 }}>Radicados vigilados ({radicados.length})</h2>
        {radicados.length === 0 ? (
          <p className="muted small">Aún no tienes radicados de la SIC. Agrega el primero arriba.</p>
        ) : (
          radicados.map((r) => {
            const partes = r.apariciones.find((a) => a.demandante);
            return (
              <div key={r.radicado} className="case" style={{ cursor: "default" }}>
                <div className="row wrap" style={{ gap: 8 }}>
                  <span className="radicado">{r.radicado}</span>
                  {r.apariciones.some((a) => a.nueva) && <span className="badge new">nuevo</span>}
                  <div className="spacer" />
                  <QuitarSic radicado={r.radicado} />
                </div>
                {partes && (
                  <div className="small" style={{ marginTop: 4 }}>
                    <b>{partes.demandante}</b> contra <b>{partes.demandado}</b>
                    <div className="muted">{partes.clase}</div>
                  </div>
                )}
                {r.apariciones.length === 0 ? (
                  <p className="muted small" style={{ margin: "8px 0 0" }}>
                    Aún no sale en las publicaciones revisadas. Te avisamos apenas aparezca.
                  </p>
                ) : (
                  <ul className="small" style={{ margin: "8px 0 0", paddingLeft: 18 }}>
                    {r.apariciones.slice(0, 15).map((a, i) => (
                      <li key={i} style={{ marginBottom: 6 }}>
                        <b>{fecha(a.fecha)}</b> · {a.titulo}
                        {a.detalle && <>: {a.detalle}</>}{" "}
                        {a.url && (
                          <>
                            <a href={a.url} target="_blank" rel="noreferrer">Ver providencia</a> ·{" "}
                          </>
                        )}
                        <a href={a.pdf} target="_blank" rel="noreferrer">Ver publicación</a>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            );
          })
        )}
      </div>
      <p className="muted small">
        Esta vigilancia es una ayuda y no reemplaza la consulta directa en la SIC. El expediente completo se ve en la{" "}
        <a href="https://consultatramites.sic.gov.co/consulta-externa" target="_blank" rel="noreferrer">Consulta de Trámites</a>{" "}
        de la SIC.
      </p>
    </div>
  );
}
