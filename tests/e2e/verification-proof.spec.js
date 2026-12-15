import { test, expect } from '@playwright/test';
import { registerVerificationProofTests } from '../../test-support/verification-proof-scenarios.js';

registerVerificationProofTests(test, expect);
