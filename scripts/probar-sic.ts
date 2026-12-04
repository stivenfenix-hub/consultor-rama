// Prueba del lector de la SIC, sin base de datos: npx tsx scripts/probar-sic.ts
import { SIC_BASE, leerListado, leerPdfSic, normalizarRadicadoSic } from "../src/lib/sic-pdf";

async function main() {
  for (const t of ["24-323077", "2024-323077", "24323077", "2024323077", "24 323077", "20-1234", "26-019129", "24-323077- -0-0", "11001310300120240012300", "hola", "24-"])
    console.log(t, "→", normalizarRadicadoSic(t));
  const ua = { headers: { "User-Agent": "Mozilla/5.0" } };
  const html = await (await fetch(`${SIC_BASE}/temas/asuntos-jurisdiccionales/notificaciones`, ua)).text();
  const pubs = leerListado(html);
  for (const p of pubs) {
    const datos = new Uint8Array(await (await fetch(p.url, ua)).arrayBuffer());
    const t0 = Date.now();
    const filas = await leerPdfSic(datos, p.tipo);
    const sin = filas.filter((f) => !f.clase).length;
    console.log(p.fecha, p.tipo, p.titulo, "| filas", filas.length, "| sin detalle", sin, "| con enlace", filas.filter((f) => f.url).length, `| ${Date.now() - t0} ms`);
    if (process.argv[2]) console.log(filas.slice(0, 2), filas.filter((f) => !f.clase).slice(0, 3));
    await new Promise((r) => setTimeout(r, 1500));
  }
}
void main();
