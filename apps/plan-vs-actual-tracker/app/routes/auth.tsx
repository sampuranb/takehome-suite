import { Form, redirect, useActionData, useNavigation, useSearchParams } from "react-router";
import { Check, LockKeyhole } from "lucide-react";
import { z } from "zod";
import { authClient } from "../auth.client";
import { safeRedirectTarget } from "../redirects";

const authFormSchema = z.object({
  intent: z.enum(["sign-in", "sign-up"]),
  name: z.string().trim().max(120).optional(),
  email: z.email("Enter a valid email address."),
  password: z.string().min(8, "Password must contain at least 8 characters."),
  next: z.string().optional(),
});

export function meta() {
  return [{ title: "Sign in | Plan vs Actual" }];
}

export async function clientAction({ request }: { request: Request }) {
  const formData = await request.formData();
  const parsed = authFormSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    return {
      error: "Please correct the highlighted details.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }

  const result =
    parsed.data.intent === "sign-up"
      ? await authClient.signUp.email({
          name: parsed.data.name?.trim() || parsed.data.email.split("@")[0],
          email: parsed.data.email,
          password: parsed.data.password,
        })
      : await authClient.signIn.email({
          email: parsed.data.email,
          password: parsed.data.password,
        });

  if (result.error) {
    return {
      error:
        result.error.status >= 500
          ? "Authentication is temporarily unavailable."
          : parsed.data.intent === "sign-in"
            ? "The email or password is incorrect."
            : "An account could not be created with those details.",
    };
  }
  throw redirect(safeRedirectTarget(parsed.data.next ?? null));
}

export default function AuthPage() {
  const actionData = useActionData<typeof clientAction>();
  const navigation = useNavigation();
  const [searchParams] = useSearchParams();
  const isSignUp = searchParams.get("mode") === "signup";
  const next = searchParams.get("next") ?? "/";
  const busy = navigation.state !== "idle";

  return (
    <main className="auth-page">
      <section className="auth-context" aria-label="Product overview">
        <a className="auth-brand" href="/auth"><span className="brand-mark" aria-hidden="true"><span>P</span><span>A</span></span><span><strong>Plan / Actual</strong><small>Monthly operating ledger</small></span></a>
        <div className="auth-statement">
          <p className="folio">Built for the monthly close</p>
          <h2>Know what moved.<br />Know why it moved.</h2>
          <p>A small, exact workspace for targets, spend, variance, and the moment a period becomes final.</p>
        </div>
        <div className="auth-ledger" aria-hidden="true">
          <div><span>APR 2026</span><span>PLAN</span><span>ACTUAL</span></div>
          <div><strong>Payroll</strong><span>$20,000</span><span>$19,800</span></div>
          <div><strong>Marketing</strong><span>$5,000</span><span>$4,800</span></div>
          <div className="auth-ledger-total"><strong>Variance</strong><span /><span>−$400</span></div>
        </div>
        <p className="auth-assurance"><LockKeyhole aria-hidden="true" />Private workspaces. Permanent period locks.</p>
      </section>

      <section className="auth-form-shell" aria-labelledby="auth-title">
        <div className="auth-form-head">
          <p className="folio">{isSignUp ? "New ledger" : "Return to ledger"}</p>
          <h1 id="auth-title">{isSignUp ? "Create your workspace" : "Sign in"}</h1>
          <p>{isSignUp ? "One account, one private set of books." : "Continue where you left the month."}</p>
        </div>

        {actionData?.error ? <div className="alert error" role="alert">{actionData.error}</div> : null}

        <Form method="post" className="stack-form">
          <input type="hidden" name="intent" value={isSignUp ? "sign-up" : "sign-in"} />
          <input type="hidden" name="next" value={next} />
          {isSignUp ? (
            <label>
              <span>Name</span>
              <input name="name" autoComplete="name" required maxLength={120} />
              {actionData?.fieldErrors?.name?.map((error) => <small className="field-error" key={error}>{error}</small>)}
            </label>
          ) : null}
          <label>
            <span>Email address</span>
            <input name="email" type="email" autoComplete="email" required />
            {actionData?.fieldErrors?.email?.map((error) => <small className="field-error" key={error}>{error}</small>)}
          </label>
          <label>
            <span>Password</span>
            <input
              name="password"
              type="password"
              aria-label="Password"
              autoComplete={isSignUp ? "new-password" : "current-password"}
              minLength={8}
              required
            />
            {isSignUp ? <small className="field-hint"><Check aria-hidden="true" />At least 8 characters</small> : null}
            {actionData?.fieldErrors?.password?.map((error) => <small className="field-error" key={error}>{error}</small>)}
          </label>
          <button type="submit" disabled={busy}>
            {busy ? "Working…" : isSignUp ? "Create account" : "Sign in"}
          </button>
        </Form>

        <p className="auth-switch">
          {isSignUp ? "Already keep a ledger here? " : "Starting a new ledger? "}
          <a href={isSignUp ? `/auth?next=${encodeURIComponent(next)}` : `/auth?mode=signup&next=${encodeURIComponent(next)}`}>
            {isSignUp ? "Sign in" : "Create an account"}
          </a>
        </p>
      </section>
    </main>
  );
}
