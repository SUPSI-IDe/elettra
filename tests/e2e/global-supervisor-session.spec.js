import { test, expect } from '@playwright/test';
import { registerSupervisorSessionTests } from '../../test-support/supervisor-session-scenarios.js';
registerSupervisorSessionTests(test, expect, { globalScope: true });
