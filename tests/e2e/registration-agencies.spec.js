import { test, expect } from '@playwright/test';
import { registerAgencyDirectoryTests } from '../../test-support/registration-agencies-scenarios.js';
registerAgencyDirectoryTests(test, expect);
