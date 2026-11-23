import { useSearch } from "wouter";
import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { SearchableSelect } from "@/components/searchable-select";
import { useAuth } from "@/components/auth-provider";
import {
  fetchSsoConfig,
  ssoStartUrl,
  fetchDevLoginConfig,
  fetchDevLoginUsers,
  devLogin,
} from "@/lib/auth-api";
import logoUrl from "@assets/logo_lenog_1783142058982.jpeg";

// Why a Lenog sign-in bounced back here — the `sso_error` values the server's
// /auth/sso/callback redirects with.
const SSO_ERRORS: Record<string, string> = {
  expired: "Sign-in took too long to complete. Try again.",
  failed: "Sign-in through Lenog didn't complete. Try again.",
  unavailable: "Lenog can't be reached right now. Try again shortly.",
  unverified:
    "Lenog didn't confirm your email address, so this system can't match you to an account. Contact your admin.",
  conflict:
    "This account is already linked to a different Lenog login. Contact a super admin.",
  no_access:
    "Your Lenog account hasn't been given access to this system. Ask a Lenog superadmin to grant it.",
};

/**
 * Sign-in is only through Lenog: there is no password here. The person's
 * Lenog email picks their account in this system, and that account's role
 * and module access decide what they see.
 *
 * Deliberately a button rather than an automatic redirect. Signing out lands
 * here, and Lenog signs an already-signed-in person straight back in — an
 * automatic redirect would make signing out impossible.
 */
export default function Login() {
  const search = useSearch();
  const ssoErrorKey = new URLSearchParams(search).get("sso_error");
  const ssoError = ssoErrorKey ? (SSO_ERRORS[ssoErrorKey] ?? SSO_ERRORS.failed) : null;
  const { data: sso, isLoading, isError, refetch, isFetching } = useQuery({
    queryKey: ["sso-config"],
    queryFn: fetchSsoConfig,
    staleTime: 30_000,
  });

  return (
    <div className="min-h-screen flex items-center justify-center bg-muted/30 p-4">
      <Card className="w-full max-w-sm">
        <CardHeader className="items-center text-center">
          <img src={logoUrl} alt="Lenog" className="h-10 mb-2 object-contain" />
          <CardTitle>Sign in</CardTitle>
          <CardDescription>Lenog HSE Management System</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {isLoading ? null : isError ? (
            <div className="space-y-2" role="alert">
              <p className="text-sm text-destructive">
                Unable to check Lenog sign-in. The server may be unavailable.
                Try again shortly or contact your admin.
              </p>
              <Button
                type="button"
                variant="outline"
                className="w-full"
                disabled={isFetching}
                onClick={() => void refetch()}
              >
                {isFetching ? "Checking…" : "Try again"}
              </Button>
            </div>
          ) : sso?.enabled ? (
            <Button
              type="button"
              className="w-full"
              onClick={() => window.location.assign(ssoStartUrl(sessionStorage.getItem("hse-account-link-return") ?? "/"))}
            >
              Sign in with Lenog
            </Button>
          ) : (
            <p className="text-sm text-destructive">
              Lenog sign-in isn't configured on this server, so nobody can sign
              in. Contact your admin.
            </p>
          )}
          {ssoError && <p className="text-sm text-destructive">{ssoError}</p>}
          {sso?.portalUrl && (
            <Button asChild variant="outline" className="w-full">
              <a href={sso.portalUrl}>Go to Lenog</a>
            </Button>
          )}
          <DevLogin />
        </CardContent>
      </Card>
    </div>
  );
}

// The built-in super admin, chosen when no specific account is picked.
const DEVELOPER = "developer";

/**
 * Development server only: sign in as any approved account, or as the
 * built-in Developer super admin, without Lenog. Renders nothing on the
 * published site, where the server also refuses the sign-in itself.
 */
function DevLogin() {
  const { refresh } = useAuth();
  const [selected, setSelected] = useState(DEVELOPER);
  const { data: config } = useQuery({
    queryKey: ["dev-login-config"],
    queryFn: fetchDevLoginConfig,
    staleTime: Infinity,
  });
  const enabled = config?.enabled === true;
  const { data: users } = useQuery({
    queryKey: ["dev-login-users"],
    queryFn: fetchDevLoginUsers,
    enabled,
  });
  const signIn = useMutation({
    mutationFn: () =>
      devLogin(selected === DEVELOPER ? undefined : Number(selected)),
    onSuccess: () => refresh(),
  });

  if (!enabled) return null;

  const options = [
    { value: DEVELOPER, label: "Developer (super admin)" },
    ...(users?.users ?? [])
      .filter((u) => u.email !== "developer@localhost")
      .map((u) => ({
        value: String(u.id),
        label: `${u.firstName} ${u.lastName} · ${u.email} · ${u.role}`,
      })),
  ];

  return (
    <div className="space-y-2 pt-2">
      <Separator />
      <p className="pt-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">
        Developer sign-in · dev server only
      </p>
      <SearchableSelect
        value={selected}
        onChange={setSelected}
        options={options}
        searchPlaceholder="Search accounts…"
      />
      <Button
        type="button"
        variant="secondary"
        className="w-full"
        disabled={signIn.isPending}
        onClick={() => signIn.mutate()}
      >
        {signIn.isPending ? "Signing in…" : "Sign in as developer"}
      </Button>
      {signIn.error && (
        <p className="text-sm text-destructive">{signIn.error.message}</p>
      )}
    </div>
  );
}
