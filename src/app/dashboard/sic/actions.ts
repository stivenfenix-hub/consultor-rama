"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { MAX_RADICADOS_SIC, agregarRadicadosSic, contarRadicadosSic, quitarRadicadoSic } from "@/lib/sic";
import { normalizarRadicadoSic } from "@/lib/sic-pdf";

type Resultado = { ok?: string; error?: string };

/** Agrega uno o varios radicados de la SIC (uno por renglón o separados por coma). */
export async function agregarSicAction(_: Resultado, form: FormData): Promise<Resultado> {
  const user = await requireUser();
  const partes = String(form.get("radicados") ?? "")
    .slice(0, 5000)
    .split(/[\n,;]+/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (!partes.length) return { error: "Escribe al menos un radicado." };
  const malos = partes.filter((p) => !normalizarRadicadoSic(p));
  if (malos.length) {
    return { error: `No parece un radicado de la SIC: ${malos.slice(0, 3).join(", ").slice(0, 120)}. Escríbelo con el año y el número, por ejemplo 24-323077.` };
  }
  const radicados = [...new Set(partes.map((p) => normalizarRadicadoSic(p)!))];
  if ((await contarRadicadosSic(user.id)) + radicados.length > MAX_RADICADOS_SIC) {
    return { error: `Puedes vigilar hasta ${MAX_RADICADOS_SIC} radicados de la SIC.` };
  }
  const n = await agregarRadicadosSic(user.id, radicados);
  revalidatePath("/dashboard/sic");
  return n ? { ok: n === 1 ? "Listo: ya vigilamos ese radicado." : `Listo: ya vigilamos ${n} radicados.` } : { ok: "Ya lo tenías en tu lista." };
}

export async function quitarSicAction(radicado: string): Promise<Resultado> {
  const user = await requireUser();
  await quitarRadicadoSic(user.id, String(radicado));
  revalidatePath("/dashboard/sic");
  redirect("/dashboard/sic");
}
