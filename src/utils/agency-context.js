// Scope comes from the relevant current identity or immutable API snapshot.
// Work with no recorded agency remains unknown, even for a global owner.
export const agencyContextLabel = (scope, name, translate) => {
  if (scope === "global") return translate("session.scope.global");
  if (scope === "not_applicable") return translate("monitor.not_applicable");
  return name || translate("monitor.unknown_agency");
};
