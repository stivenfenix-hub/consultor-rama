import { redirect } from "next/navigation";
import { getCurrentUser, homePath } from "@/lib/auth";
import { BrandLogo } from "@/components/brand-logo";
import { RegisterForm } from "./register-form";
import { GoogleButton } from "@/components/google-button";

export const metadata = { title: "Crear cuenta · Estradox", alternates: { canonical: "/register" } };

export default async function RegisterPage() {
  const user = await getCurrentUser();
  if (user) redirect(homePath(user.role));

  return (
    <div className="container">
      <div className="center tall">
        <div className="card">
          <div style={{ marginBottom: 12 }}><BrandLogo /></div>
          <h1>Crear cuenta</h1>
          <p className="muted small">
            Regístrate para empezar a seguir tus procesos judiciales. Las novedades
            de tus procesos te llegarán al correo con el que te registres (si usas
            Google, al de tu cuenta de Google).
          </p>
          <GoogleButton separador="o regístrate con tu correo" />
          <RegisterForm />
        </div>
      </div>
    </div>
  );
}
