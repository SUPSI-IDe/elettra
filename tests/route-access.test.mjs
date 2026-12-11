import assert from "node:assert/strict";
import test from "node:test";
import { resolveRouteSlug } from "../src/utils/route-access.js";

test("application entry depends on the validated session", () => {
  assert.equal(resolveRouteSlug("", false), "landing");
  assert.equal(resolveRouteSlug("", true, "analyst"), "home");
});

test("authenticated users cannot navigate back to guest authentication screens", () => {
  for (const slug of ["landing", "login", "register"]) {
    assert.equal(resolveRouteSlug(slug, true, "analyst"), "home");
    assert.equal(resolveRouteSlug(slug, false), slug);
  }
});

test("protected deep links are preserved only with an active session", () => {
  for (const slug of ["home", "buses", "shifts", "simulation-results", "yearly-analysis-results", "settings"]) {
    assert.equal(resolveRouteSlug(slug, true, "analyst"), slug);
    assert.equal(resolveRouteSlug(slug, false), "login");
  }
  assert.equal(resolveRouteSlug("about", true, "analyst"), "about");
  assert.equal(resolveRouteSlug("about", false), "about");
});

test("company management requires an ordinary account with personal workspaces", () => {
  for (const role of ["analyst", "viewer", "admin"]) {
    assert.equal(resolveRouteSlug("companies", true, role, true, true), "companies");
    assert.equal(resolveRouteSlug("companies", true, role), "settings");
  }
  assert.equal(resolveRouteSlug("companies", true, "supervisor", true, true), "supervision");
  assert.equal(resolveRouteSlug("companies", false), "login");
});
