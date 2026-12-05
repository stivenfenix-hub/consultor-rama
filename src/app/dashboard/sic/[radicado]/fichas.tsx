"use client";

import { useState } from "react";
import { DocButtons, DocumentViewer, type ViewerDoc } from "@/components/document-viewer";
import { Icon } from "@/components/icon";

export type NovedadSic = {
  id: number;
  publicacionId: number;
  fecha: string;
  titulo: string;
  detalle: string | null;
  /** Página oficial de la providencia (solo en los estados). */
  oficial: string | null;
  nueva: boolean;
};

const providencia = (n: NovedadSic): ViewerDoc => ({
  id: `sic-p-${n.id}`,
  nombre: n.detalle?.replace(/\s*\(.*\)\s*$/, "") || "Providencia",
  tipo: "pdf",
  ruta: `/api/sic-archivo/${n.id}?doc=providencia`,
  fuente: "la SIC",
});
const publicacion = (n: NovedadSic): ViewerDoc => ({
  id: `sic-e-${n.id}`,
  nombre: n.titulo,
  tipo: "pdf",
  ruta: `/api/sic-archivo/${n.id}?doc=publicacion`,
  fuente: "la SIC",
});

/** Pestañas de un radicado de la SIC, iguales a las de un proceso de la Rama. */
export function FichasSic({
  datos,
  novedades,
  partes,
}: {
  datos: { label: string; value: string }[];
  novedades: NovedadSic[];
  partes: { rol: string; nombre: string }[];
}) {
  const [tab, setTab] = useState<"resumen" | "actuaciones" | "documentos" | "partes">("actuaciones");
  const [visor, setVisor] = useState<ViewerDoc | null>(null);
  // Un estado puede traer varias filas del mismo radicado: su PDF va una sola vez.
  const documentos = novedades.flatMap((n, i) => [
    ...(n.oficial ? [{ doc: providencia(n), nota: `${n.fecha} · ${n.titulo}` }] : []),
    ...(novedades.findIndex((x) => x.publicacionId === n.publicacionId) === i
      ? [{ doc: publicacion(n), nota: `${n.fecha} · Publicación de la SIC` }]
      : []),
  ]);
  const tabs = [
    { key: "resumen", label: "Resumen", n: 0 },
    { key: "actuaciones", label: "Actuaciones", n: novedades.length },
    { key: "documentos", label: "Documentos", n: documentos.length },
    { key: "partes", label: "Partes", n: partes.length },
  ] as const;

  return (
    <div>
      <div className="tabbar">
        {tabs.map((t) => (
          <button key={t.key} className={`tab ${tab === t.key ? "active" : ""}`} onClick={() => setTab(t.key)}>
            {t.label}
            {t.n > 0 && <span className="tab-count">{t.n}</span>}
          </button>
        ))}
      </div>

      <div className="card">
        {tab === "resumen" && (
          <>
            <h2>Datos del proceso</h2>
            <Datos filas={datos.map((d) => [d.label, d.value])} />
          </>
        )}

        {tab === "actuaciones" && (
          <>
            <h2>Actuaciones ({novedades.length})</h2>
            {novedades.length === 0 && (
              <p className="muted small">
                ✅ Tu proceso está vigilado. Por ahora la SIC no ha publicado avisos de este radicado. Con la nueva
                tecnología de Estradox revisamos sus publicaciones cada día hábil y te notificamos apenas salga un aviso.
              </p>
            )}
            {novedades.map((n) => (
              <div key={n.id} className={`event ${n.nueva ? "unseen" : ""}`}>
                <div className="date">
                  {n.fecha}
                  {n.nueva && <span className="badge new" style={{ marginLeft: 8 }}>nueva</span>}
                </div>
                <div className="name">{n.detalle ?? n.titulo}</div>
                {n.detalle && <div className="note">{n.titulo}</div>}
                <div className="row wrap" style={{ gap: 8, marginTop: 8 }}>
                  {n.oficial ? (
                    <DocButtons doc={providencia(n)} onVer={setVisor} etiqueta="Ver PDF" />
                  ) : (
                    <DocButtons doc={publicacion(n)} onVer={setVisor} etiqueta="Ver publicación" />
                  )}
                </div>
              </div>
            ))}
          </>
        )}

        {tab === "documentos" && (
          <>
            <h2>Documentos ({documentos.length})</h2>
            {documentos.length === 0 && <p className="muted small">Aquí verás los documentos apenas la SIC publique un aviso de este radicado. Te notificamos cuando salga.</p>}
            {documentos.map(({ doc, nota }) => (
              <div key={doc.id} className="doc-row">
                <div style={{ minWidth: 0 }}>
                  <div className="name"><Icon name="file" size={16} /> {doc.nombre}</div>
                  <div className="muted small">{nota}</div>
                </div>
                <DocButtons doc={doc} onVer={setVisor} etiqueta="Ver" />
              </div>
            ))}
          </>
        )}

        {tab === "partes" && (
          <>
            <h2>Partes ({partes.length})</h2>
            {partes.length === 0 ? (
              <p className="muted small">Las partes se completan solas cuando la SIC publique el primer aviso de este radicado.</p>
            ) : (
              <Datos filas={partes.map((p) => [p.rol, p.nombre])} />
            )}
          </>
        )}
      </div>

      {visor && <DocumentViewer doc={visor} onClose={() => setVisor(null)} />}
    </div>
  );
}

function Datos({ filas }: { filas: string[][] }) {
  return (
    <dl className="small" style={{ margin: 0 }}>
      {filas.map(([label, value]) => (
        <div key={label} style={{ display: "flex", gap: 8, padding: "4px 0" }}>
          <dt className="muted" style={{ minWidth: 160 }}>{label}</dt>
          <dd style={{ margin: 0 }}>{value}</dd>
        </div>
      ))}
    </dl>
  );
}
