import assert from 'node:assert/strict';
import test from 'node:test';
import { agencyContextLabel } from '../src/utils/agency-context.js';
import { translations } from '../src/i18n/translations.js';
for (const lang of ['en','it','fr','de']) test(`agency scopes and preserved attribution are translated in ${lang}`, () => {
  const t = key => translations[lang][key] ?? key;
  assert.equal(agencyContextLabel('global', null, t), t('session.scope.global'));
  assert.equal(agencyContextLabel('unknown', null, t), t('monitor.unknown_agency'));
  assert.notEqual(agencyContextLabel('global', null, t), agencyContextLabel('unknown', null, t));
  assert.equal(agencyContextLabel(undefined, 'Historical agency', t), 'Historical agency');
  assert.equal(agencyContextLabel('not_applicable', null, t), t('monitor.not_applicable'));
  for (const key of ['session.scope.global_description','monitor.preserved_before_global_scope','monitor.provenance_owner_mismatch','inspect.provenance_title','inspect.provenance_owner','inspect.provenance_captured']) {
    assert.notEqual(t(key), key); assert.ok(t(key).trim());
  }
});
