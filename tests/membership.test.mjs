import test from "node:test";
import assert from "node:assert/strict";
import {
  canAccessWheelLab,
  getUserMembershipTier,
  hasPaidMembership,
} from "../web/src/services/membership.js";

test("membership entitlement gating blocks guests and requires explicit opt-in for Wheel Lab", () => {
  assert.equal(getUserMembershipTier(null), "guest");
  assert.equal(hasPaidMembership(null), false);
  assert.equal(canAccessWheelLab(null, true), false);

  const freeUser = { id: "u1", app_metadata: { membership_tier: "guest" } };
  assert.equal(hasPaidMembership(freeUser), false);
  assert.equal(canAccessWheelLab(freeUser, true), false);

  const memberUser = { id: "u2", app_metadata: { membership_tier: "member" } };
  assert.equal(getUserMembershipTier(memberUser), "member");
  assert.equal(hasPaidMembership(memberUser), true);
  // Even for paid members, Wheel Lab is hidden until explicitly opted in
  assert.equal(canAccessWheelLab(memberUser, false), false);
  assert.equal(canAccessWheelLab(memberUser, true), true);

  const foundingUser = { id: "u3", app_metadata: { membership_tier: "founding" } };
  assert.equal(hasPaidMembership(foundingUser), true);
  assert.equal(canAccessWheelLab(foundingUser, true), true);
});
