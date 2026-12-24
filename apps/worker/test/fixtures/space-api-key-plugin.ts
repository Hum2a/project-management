/** Synthetic compatibility fixture. Never imported into the Worker router,
 * browser Better Auth instance, or production credential issuance path. */
import { betterAuth, type BetterAuthOptions } from "better-auth";
import { apiKey } from "@better-auth/api-key";

export const pluginConfig = "private-space-rehearsal";
const prefix = "pm_space_service_";
const validKey = /^pm_space_service_[a-f0-9]{64}$/;
const readOnly = { space: ["read"] };

export function pluginOptions(database: BetterAuthOptions["database"]) {
  return {
    database,
    baseURL: "https://synthetic.example.test",
    basePath: "/synthetic-private-key-fixture",
    secret: "synthetic-plugin-fixture-only-not-a-secret",
    logger: { disabled: true },
    plugins: [apiKey({
      configId: pluginConfig,
      references: "user",
      storage: "database",
      fallbackToDatabase: false,
      deferUpdates: false,
      disableKeyHashing: false,
      enableSessionForAPIKeys: false,
      enableMetadata: false,
      defaultPrefix: prefix,
      defaultKeyLength: 64,
      customKeyGenerator: async () => prefix + Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,"0")).join(""),
      startingCharactersConfig: {shouldStore:true,charactersLength:prefix.length+6},
      keyExpiration: { defaultExpiresIn: 86400, minExpiresIn:1, maxExpiresIn:90 },
      rateLimit: { enabled:true, timeWindow:60_000, maxRequests:60 },
      permissions: { defaultPermissions: {} },
    })],
  } satisfies BetterAuthOptions;
}

/** Plugin authenticates possession and checks the fixed action. The Projects
 * resource boundary must be a separate verified key-ID binding and a current
 * DB grant check. Never use plugin referenceId/metadata as an account, space,
 * or service principal, never create a session from an API key. */
export type Scope = Readonly<{account:string;spaceId:string;principalId:string;credentialId:string;ownerReference:string}>;
type Binding = Scope & {keyId:string;active:boolean;capabilities:string[]};
type Lookup = (keyId:string)=>Promise<Binding|null>;

export function syntheticPluginAdapter(database:BetterAuthOptions["database"], lookup:Lookup) {
  const auth=betterAuth(pluginOptions(database));
  return {
    // Test-only access to official direct server calls, not a public handler.
    auth,
    async issue(ownerReference:string,name:string) {
      return auth.api.createApiKey({body:{configId:pluginConfig,userId:ownerReference,name,expiresIn:86400,permissions:readOnly}});
    },
    async resolve(raw:string,account:string,spaceId:string,action:"read"|"write"):Promise<Scope|null> {
      if(!validKey.test(raw)||action!=="read")return null;
      try {
        const result=await auth.api.verifyApiKey({body:{configId:pluginConfig,key:raw,permissions:readOnly}});
        const key=result.key;
        const expiry=key?.expiresAt?new Date(key.expiresAt).getTime():NaN;
        if(!result.valid||!key||!key.enabled||key.configId!==pluginConfig||!key.id||!Number.isFinite(expiry)||expiry<=Date.now())return null;
        const binding=await lookup(key.id);
        if(!binding||binding.keyId!==key.id||!binding.active||binding.ownerReference!==key.referenceId||
          binding.account!==account||binding.spaceId!==spaceId||binding.capabilities.length!==1||binding.capabilities[0]!=="read")return null;
        const {principalId,credentialId,ownerReference}=binding;
        return {account,spaceId,principalId,credentialId,ownerReference};
      } catch {return null;}
    },
  };
}
