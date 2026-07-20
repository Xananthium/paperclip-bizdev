import { redirect } from "next/navigation";
import { demoAutoLoginEmail } from "@/env";
import { LoginForm } from "./LoginForm";

export default function LoginPage() {
  // Temporary demo exposure only (see DEMO_AUTO_LOGIN_EMAIL in
  // src/env.ts): skip the login form entirely and go straight to the
  // dashboard, where getAuth() auto-resolves the configured demo user.
  // No-op — falls through to the normal form — whenever the env var is
  // unset, which is every real deployment.
  if (demoAutoLoginEmail()) {
    redirect("/dashboard");
  }

  return <LoginForm />;
}
