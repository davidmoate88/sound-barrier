import type { Env } from "./env";
import type { ResolvedIdentity } from "@engcore/auth-client";

export type AppEnv = {
  Bindings: Env;
  Variables: {
    identity: ResolvedIdentity;
  };
};
