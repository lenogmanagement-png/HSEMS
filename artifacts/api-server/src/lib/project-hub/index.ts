/**
 * Project Hub read-only integration client (Stage 3B-2).
 *
 * Independent module: not imported by any route, page or job. Nothing in
 * HSE MS calls it yet, so it changes no running behaviour. See
 * docs/project-hub-client.md.
 */
export * from "./contract";
export * from "./config";
export * from "./client";
export * from "./assess";
