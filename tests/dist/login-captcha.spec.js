import { test, expect } from "@playwright/test";
import { registerLoginCaptchaTests } from "../../test-support/login-captcha-scenarios.js";

registerLoginCaptchaTests(test, expect);
