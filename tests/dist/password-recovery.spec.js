import { test, expect } from "@playwright/test";
import { registerRecoveryRequestTests } from "../../test-support/password-recovery-scenarios.js";
registerRecoveryRequestTests(test, expect);
