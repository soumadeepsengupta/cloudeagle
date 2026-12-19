/**
 * Vercel entry point.
 *
 * vercel.json routes every path here, including the static files, so there is
 * exactly one handler in both places and nothing can drift between how the app
 * behaves locally and how it behaves deployed.
 *
 * The one real difference is time. A Vercel function is killed at its
 * maxDuration, and writing an integration takes tens of seconds, so the stream
 * can be cut off mid-run on a short limit. Reading the documentation (step 1 to
 * step 2) finishes well inside it. See README, "Deploying to Vercel".
 */
export { handler as default } from "../server.mjs";
