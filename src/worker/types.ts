import type { Env } from "./env";
import type { ResolvedIdentity } from "./identity";

export type AppEnv = {
  Bindings: Env;
  Variables: {
    identity: ResolvedIdentity;
  };
};
