import { expect, test } from "@playwright/test";
import { registerRegistrationCaptchaTests } from "../../test-support/registration-captcha-scenarios.js";

registerRegistrationCaptchaTests(test, expect);
