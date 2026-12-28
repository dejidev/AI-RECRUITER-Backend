// Loaded before the rest of the app, with `node --import ./dist/instrument.js`, so Sentry
// (when SENTRY_DSN is set) can watch everything from the start.
import { initSentry } from "./lib/sentry.js";

initSentry();
