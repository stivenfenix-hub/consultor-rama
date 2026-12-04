import { getDocumentProxy } from "unpdf";

// Lector de las publicaciones de la SIC (Delegatura para Asuntos Jurisdiccionales):
// el listado de la sede electrónica y los PDF de estados y fijaciones en lista.
// Aparte de sic.ts para poder probarlo sin base de datos.

export const SIC_BASE = "https://sedeelectronica.sic.gov.co";

export type PublicacionSic = { url: string; titulo: string; tipo: "estado" | "fijacion"; fecha: string | null };
export type EntradaSic = {
  radicado: string;
  clase: string | null;
  demandante: string | null;
  demandado: string | null;
  /** "Auto 145494 de 2026" o el traslado con sus fechas. */
  detalle: string | null;
  /** Enlace oficial a la providencia. */
  url: string | null;
};

/** "24-323077": año en dos dígitos y número sin ceros a la izquierda. null si no es un radicado de la SIC. */
export function normalizarRadicadoSic(texto: string): string | null {
  const t = texto.trim().replace(/[–—]/g, "-");
  const m = t.match(/^(?:20)?(\d{2})[\s-]+0*([1-9]\d{1,6})(?:[\s-].*)?$/) ?? t.match(/^(?:20)?(\d{2})0*([1-9]\d{1,5})$/);
  return m ? `${m[1]}-${m[2]}` : null;
}

const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const limpio = (s: string) =>
  s.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();

/** Publicaciones del listado: va en orden (fecha del día y debajo sus PDF). */
export function leerListado(html: string): PublicacionSic[] {
  const salida: PublicacionSic[] = [];
  let fecha: string | null = null;
  const re = /\b(Ene|Feb|Mar|Abr|May|Jun|Jul|Ago|Sep|Oct|Nov|Dic)[a-z]*\.?\s+(\d{1,2}),\s+(\d{4})|<a\b[^>]*href="([^"]+\.pdf)"[^>]*>([\s\S]*?)<\/a>/gi;
  for (const m of html.matchAll(re)) {
    if (m[1]) {
      const mes = MESES.indexOf(m[1].toLowerCase()) + 1;
      fecha = `${m[3]}-${String(mes).padStart(2, "0")}-${m[2].padStart(2, "0")}`;
      continue;
    }
    const url = new URL(m[4].replace(/&amp;/g, "&"), SIC_BASE);
    const archivo = decodeURIComponent(url.pathname.split("/").pop() ?? "").replace(/\.pdf$/i, "").replace(/\s+/g, " ").trim();
    if (url.origin !== SIC_BASE || !/\/notificaciones\d{4}\//.test(url.pathname)) continue;
    const tipo = /^estado/i.test(archivo) ? "estado" : /^fijaci/i.test(archivo) ? "fijacion" : null;
    if (!tipo || salida.some((p) => p.url === url.href)) continue;
    // "ESTADO 218" → "Estado 218"; "FIJACIÓN EN LISTA No. 215" → "Fijación en lista No. 215".
    const t = limpio(archivo).toLowerCase().replace(/\bno\./, "No.").replace(/fijacion/, "fijación");
    salida.push({ url: url.href, titulo: t.charAt(0).toUpperCase() + t.slice(1), tipo, fecha });
  }
  return salida;
}

type Trozo = { x: number; y: number; t: string };
type Celda = { x: number; y: number; t: string };

/** Une los renglones de una misma celda (misma columna, uno debajo del otro). */
function celdas(trozos: Trozo[]): Celda[] {
  const columnas = new Map<number, Trozo[]>();
  for (const t of trozos) columnas.set(Math.round(t.x), [...(columnas.get(Math.round(t.x)) ?? []), t]);
  const salida: Celda[] = [];
  for (const [x, lista] of columnas) {
    lista.sort((a, b) => b.y - a.y);
    let grupo: Trozo[] = [];
    const cerrar = () => {
      if (grupo.length) salida.push({ x, y: (grupo[0].y + grupo[grupo.length - 1].y) / 2, t: grupo.map((g) => g.t).join(" ").replace(/\s+/g, " ").trim() });
      grupo = [];
    };
    for (const t of lista) {
      if (grupo.length && grupo[grupo.length - 1].y - t.y > 13) cerrar();
      grupo.push(t);
    }
    cerrar();
  }
  return salida;
}

/**
 * Filas de un PDF de la SIC. Las tablas que genera su sistema tienen 8 columnas
 * fijas; si una fila no cuadra (PDF hechos a mano) queda solo el radicado, sin
 * arriesgar datos de la fila de al lado.
 */
export async function leerPdfSic(datos: Uint8Array, tipo: PublicacionSic["tipo"]): Promise<EntradaSic[]> {
  const pdf = await getDocumentProxy(datos, { verbosity: 0 });
  const filas = new Map<string, EntradaSic>();
  for (let n = 1; n <= pdf.numPages; n++) {
    const pagina = await pdf.getPage(n);
    const [texto, notas] = await Promise.all([pagina.getTextContent(), pagina.getAnnotations()]);
    const trozos: Trozo[] = [];
    for (const i of texto.items) {
      if ("str" in i && i.str.trim()) trozos.push({ x: i.transform[4], y: i.transform[5], t: i.str.trim() });
    }
    const todas = celdas(trozos);
    // Renglones completos: el radicado puede venir partido en trozos ("24", "-", "92560").
    const renglones = new Map<number, Trozo[]>();
    for (const t of trozos) renglones.set(Math.round(t.y), [...(renglones.get(Math.round(t.y)) ?? []), t]);
    for (const [y, lista] of renglones) {
      const linea = lista.sort((a, b) => a.x - b.x).map((t) => t.t).join(" ");
      const m = linea.match(/^\d{1,4}\s+(\d{2})\s*-\s*0*([1-9]\d{1,6})\b/);
      if (!m) continue;
      const radicado = `${m[1]}-${m[2]}`;
      const c = todas.filter((k) => Math.abs(k.y - y) <= 2.5).sort((a, b) => a.x - b.x);
      const completa = c.length === 8 && normalizarRadicadoSic(c[1].t) === radicado;
      const enlace = notas.find(
        (a: { url?: string; rect?: number[] }) =>
          a.url?.startsWith("https://visordocs.sic.gov.co") && a.rect && a.rect[1] - 2 <= y && y <= a.rect[3] + 2,
      ) as { url?: string } | undefined;
      const entrada: EntradaSic = {
        radicado,
        clase: completa ? c[2].t : null,
        demandante: completa ? c[3].t : null,
        demandado: completa ? c[4].t : null,
        detalle: !completa ? null : tipo === "estado" ? `${c[7].t} (${c[6].t})` : `${c[7].t} Del ${c[5].t} al ${c[6].t}.`,
        url: enlace?.url ?? null,
      };
      filas.set(`${radicado}|${entrada.detalle ?? ""}`, entrada);
    }
    pagina.cleanup();
  }
  await pdf.destroy();
  return [...filas.values()];
}
