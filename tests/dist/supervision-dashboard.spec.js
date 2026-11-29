import { test, expect } from '@playwright/test';
import { registerDashboardTests } from '../../test-support/supervision-dashboard-scenarios.js';
registerDashboardTests(test, expect);
