// Synthetic affiliation used by ordinary positive fixtures. Unknown requests
// still go through their own mocks; this never substitutes for /auth/me.
export const installIdentityAgencyFixture = test => {
  test.beforeEach(async ({ context }) => {
    await context.route('**/api/v1/agency/agencies/test-agency', route => route.fulfill({
      json: { id: 'test-agency', agency_name: 'Test agency', gtfs_agency_id: 'TEST' },
    }));
  });
};
