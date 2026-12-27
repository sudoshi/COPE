// Compatibility entry point. The native test suite owns the loopback API.
// Use fictional data only. Restarting the process clears all fixture state.
import { startCheckInFixture } from '../apps/ios/Fixtures/CheckIn.mjs';
startCheckInFixture();
