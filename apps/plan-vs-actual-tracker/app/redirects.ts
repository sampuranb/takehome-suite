const redirectBase = new URL("https://redirect.invalid");

export function safeRedirectTarget(
  value: FormDataEntryValue | string | null,
): string {
  if (typeof value !== "string" || !value.startsWith("/")) return "/";

  try {
    const target = new URL(value, redirectBase);
    if (target.origin !== redirectBase.origin) return "/";
    return `${target.pathname}${target.search}${target.hash}`;
  } catch {
    return "/";
  }
}
