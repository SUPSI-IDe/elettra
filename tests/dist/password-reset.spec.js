import { test, expect } from "@playwright/test";
import { registerPasswordResetTests } from "../../test-support/password-reset-scenarios.js";
registerPasswordResetTests(test, expect);
