/**
 * Mirrors `ResolvedIdentity` from `@engcore/auth-client` (added in Phase 2).
 * Declared locally for now so the studies routes can be written against the
 * real shape without taking the dependency before auth is actually wired.
 */
export type OrgRole = "viewer" | "engineer" | "reviewer" | "org_admin";

export interface OrgMembership {
  orgId: string;
  orgRole: OrgRole;
  orgName: string;
  orgSlug: string;
}

export interface ProductAccess {
  orgId: string;
  productId: string;
  productKey: string;
  productName: string;
  status: string;
}

export interface ResolvedIdentity {
  userId: string;
  email: string;
  name: string | null;
  orgId: string | null;
  orgRole: OrgRole | null;
  orgs: OrgMembership[];
  productAccess: ProductAccess[];
  isPlatformOwner: boolean;
}
