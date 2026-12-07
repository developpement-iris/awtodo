import { PublicClientApplication, type AuthenticationResult } from "@azure/msal-browser";
import { getSsoConfig } from "../../api/client";

/** Connexion Microsoft (session du 2026-11-16). Flux par redirection, pas par
 * fenêtre surgissante : l'en-tête `Cross-Origin-Opener-Policy: same-origin`
 * du site couperait le lien avec la fenêtre de connexion. MSAL ne sert qu'à
 * obtenir le jeton d'identité ; la session Awtodo reste celle du backend. */

let msalPromise: Promise<PublicClientApplication | null> | null = null;
let redirectPromise: Promise<AuthenticationResult | null> | null = null;

const SCOPES = ["openid", "profile", "email"];

function getMsal(): Promise<PublicClientApplication | null> {
  if (!msalPromise) {
    msalPromise = getSsoConfig()
      .then(async (config) => {
        if (!config.enabled) return null;
        const msal = new PublicClientApplication({
          auth: {
            clientId: config.client_id,
            authority: `https://login.microsoftonline.com/${config.tenant_id}`,
            redirectUri: `${window.location.origin}/`,
          },
          cache: { cacheLocation: "sessionStorage" },
        });
        await msal.initialize();
        return msal;
      })
      .catch(() => {
        msalPromise = null;
        return null;
      });
  }
  return msalPromise;
}

/** Jeton d'identité rapporté par le retour de Microsoft, s'il y en a un.
 * Mémorisé : le double montage de React en développement ne doit pas
 * traiter deux fois la même réponse. */
export function consumeMicrosoftRedirect(): Promise<AuthenticationResult | null> {
  if (!redirectPromise) {
    redirectPromise = getMsal().then((msal) => (msal ? msal.handleRedirectPromise() : null));
  }
  return redirectPromise;
}

/** Part vers la page de connexion Microsoft. Renvoie `false` si la connexion
 * Microsoft n'est pas configurée sur ce serveur. */
export async function startMicrosoftLogin(): Promise<boolean> {
  const msal = await getMsal();
  if (!msal) return false;
  redirectPromise = null;
  await msal.loginRedirect({ scopes: SCOPES, prompt: "select_account" });
  return true;
}

// Formulaires du métier pour les fiches projets (session du 2026-12-07) :
// même application Entra, mais le jeton d'identité est envoyé tel quel à
// chaque appel (en-tête `X-Microsoft-Id-Token`) et ne crée aucune session ni
// aucun compte Awtodo. Retour de Microsoft sur `/fiche` (URL déclarée dans
// Entra) ; MSAL ramène ensuite la personne sur la page d'où elle est partie.

const METIER_REDIRECT_PATH = "/fiche";

function isFresh(result: AuthenticationResult): boolean {
  const exp = (result.idTokenClaims as { exp?: number } | undefined)?.exp;
  return Boolean(result.idToken) && (!exp || exp * 1000 - Date.now() > 60_000);
}

/** Jeton d'identité utilisable pour les formulaires du métier : celui du
 * retour de Microsoft, sinon celui du compte déjà connecté dans cet onglet
 * (rafraîchi en silence). `null` : il faut se connecter. */
export async function getMetierIdToken(): Promise<{ idToken: string; name: string } | null> {
  const msal = await getMsal();
  if (!msal) return null;
  const fromRedirect = await consumeMicrosoftRedirect();
  if (fromRedirect && isFresh(fromRedirect)) {
    msal.setActiveAccount(fromRedirect.account);
    return { idToken: fromRedirect.idToken, name: fromRedirect.account?.name ?? "" };
  }
  const account = msal.getActiveAccount() ?? msal.getAllAccounts()[0];
  if (!account) return null;
  try {
    let result = await msal.acquireTokenSilent({ scopes: SCOPES, account });
    if (!isFresh(result)) result = await msal.acquireTokenSilent({ scopes: SCOPES, account, forceRefresh: true });
    return isFresh(result) ? { idToken: result.idToken, name: account.name ?? "" } : null;
  } catch {
    return null;
  }
}

/** Connexion Microsoft pour les formulaires du métier. `false` si la
 * connexion Microsoft n'est pas configurée sur ce serveur. */
export async function startMetierLogin(): Promise<boolean> {
  const msal = await getMsal();
  if (!msal) return false;
  redirectPromise = null;
  await msal.loginRedirect({
    scopes: SCOPES,
    prompt: "select_account",
    redirectUri: `${window.location.origin}${METIER_REDIRECT_PATH}`,
  });
  return true;
}

export async function metierLogout(): Promise<void> {
  const msal = await getMsal();
  const account = msal?.getActiveAccount() ?? msal?.getAllAccounts()[0];
  if (msal && account) {
    await msal.clearCache({ account });
    msal.setActiveAccount(null);
  }
}
