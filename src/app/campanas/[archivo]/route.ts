import { leerImagenCampana } from "@/lib/campanas";

export const dynamic = "force-dynamic";

// GET /campanas/<uuid>.jpg -> la imagen de una campaña, desde el disco de Hostinger.
// La ven los correos y la descarga el servicio de WhatsApp, que manda como foto (con el
// texto de pie) lo que esté en /campanas/*.jpg. Los archivos de public/campanas van primero.
export async function GET(_req: Request, { params }: { params: Promise<{ archivo: string }> }) {
  const { archivo } = await params;
  const datos = archivo.endsWith(".jpg") ? await leerImagenCampana(archivo.slice(0, -4)) : null;
  if (!datos) return new Response("No encontrado", { status: 404 });
  return new Response(new Uint8Array(datos), {
    headers: {
      "Content-Type": "image/jpeg",
      "Content-Length": String(datos.length),
      "Cache-Control": "public, max-age=31536000, immutable",
      "X-Robots-Tag": "noindex",
    },
  });
}
