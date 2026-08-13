type AuthError = { status: number };
type AuthResult = { error: AuthError | null };

const authServerUrl = import.meta.env.VITE_AUTH_SERVER_URL ?? "http://localhost:3005";

async function post(path: string, body?: Record<string, string>): Promise<AuthResult> {
  try {
    const response = await fetch(`${authServerUrl}/api/auth/${path}`, {
      method: "POST",
      credentials: "include",
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    return { error: response.ok ? null : { status: response.status } };
  } catch {
    return { error: { status: 503 } };
  }
}

export const authClient = {
  signUp: {
    email(input: { name: string; email: string; password: string }) {
      return post("sign-up/email", input);
    },
  },
  signIn: {
    email(input: { email: string; password: string }) {
      return post("sign-in/email", input);
    },
  },
  signOut() {
    return post("sign-out");
  },
};
