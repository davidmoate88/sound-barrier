const AUTH_ORIGIN = "https://auth.engcore.co.uk";

/** engcore-auth's hosted sign-in page, returning to the given in-app path after sign-in. */
export function signInPath(returnTo: string): string {
  const callbackUrl = new URL(returnTo, window.location.origin).toString();
  return `${AUTH_ORIGIN}/api/auth/signin?callbackUrl=${encodeURIComponent(callbackUrl)}`;
}
