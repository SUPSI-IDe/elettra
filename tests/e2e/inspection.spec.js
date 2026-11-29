import { test, expect } from '@playwright/test';
import { registerInspectionTests } from '../../test-support/inspection-scenarios.js';
registerInspectionTests(test, expect);
