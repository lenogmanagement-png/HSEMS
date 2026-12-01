# Toolbox photographic evidence repair

## Cause and change

The old route used multer disk storage in `uploads-toolbox`. PostgreSQL retained only filenames, MIME type, size and the meeting foreign key. Image URLs already used the authenticated API, but that API could only retrieve a local disk file. Local files were excluded from source/deployment artifacts and no persistent image storage was configured in this module. An earlier path change also left possible historical files in doubled `artifacts/api-server` directories. Missing disk files therefore produced broken thumbnails despite intact attachment records.

New uploads commit metadata and image bytes together in PostgreSQL, the application's existing persistent storage, using an additive `hse_toolbox_photo_files` table keyed to the existing photo ID. The three-photo limit is serialized per meeting, including concurrent uploads. Photo bytes are never included in meeting-list JSON. The existing session/HSE permissions protect upload, retrieval and removal; retrieval uses private/no-store responses and detected raster MIME types. JPEG, PNG, GIF and WebP are accepted, up to 10 MiB each. SVG and other unsupported formats are rejected.

The evidence panel and existing browser-print/PDF report share an image component that displays a readable unavailable message on retrieval/decode failure. Printing waits for report assets. No meeting details, attendance, participant records, or other modules are rewritten.

## Development verification

Run `pnpm --filter @workspace/api-server run test:toolbox:photos` with the Vite Development server available at `TOOLBOX_BROWSER_URL` (default http://127.0.0.1:24452).

The API suite uses a disposable PostgreSQL cluster and a separate API process. It checks one photo, a batch of three, exact retrieved bytes, save/reopen/list refresh, logout denial and renewed access, API and database restarts, production-mode API execution, historical file recovery, missing-file responses, metadata preservation, unsupported/oversize uploads, permissions, deletion, atomic rollback on storage failure, and simultaneous requests against the limit. Browser tests use synthetic responses to check previews, reload/relogin/reopen, attachment-limit controls, missing messages, and report contents. These do not constitute live Production verification.

`pnpm run typecheck` checks both application packages. The connected Development database had zero photo records at investigation time. Migration 023 was applied there without modifying existing meeting or attendance rows.

## Before publishing to Production

1. Confirm Production's `APP_DATABASE_URL` (preferred) or `DATABASE_URL` resolves to the intended persistent PostgreSQL database. Credentials must remain server-side. No object-storage bucket or public URL is required. Keep normal database backups, which now also protect photographs.
2. Back up the Production database and surviving upload directories using the existing operational backup process. Do this on the runtime holding original files, before replacing/restarting it. Development disk does not contain Production uploads, and different autoscaling instances may hold different historical files.
3. In that environment, with this checkout's recovery utility available, audit read-only:
   `pnpm --filter @workspace/api-server run toolbox:photos:recover`
4. Apply the additive table and copy recoverable files before publishing:
   `pnpm --filter @workspace/api-server run toolbox:photos:recover --apply`
   This copies recognized images from known current/legacy paths, never moves/deletes source files, never overwrites existing database image bytes, and leaves missing photo metadata intact. Repeat on any old instance holding additional files, against the same database. If the old runtime cannot run the utility, securely preserve its upload directories and run the utility where those directories and the intended database are both accessible.
5. Ensure the publish schema diff only adds `hse_toolbox_photo_files` for this repair and preserves all existing objects/data. The same table is declared in the Drizzle schema. Migration 023 is shipped with the API build and included in the existing startup migration runner; startup validates its columns. Startup also attempts the same non-destructive recovery, but cannot recover files already lost during republishing.
6. Publish through the existing deployment process. Verify live Production: upload one and then three photographs; save, reopen, refresh, sign out/in; inspect the report/PDF; restart/republish and retrieve the same images; verify historical attachments and attendee counts remain intact. Confirm unauthenticated retrieval is rejected. Do not close the incident until these checks pass.

A historical filename without surviving image bytes cannot reconstruct a photograph. Any `missing` result needs investigation of other old instances, filesystem backups, prior exports or the original uploader. This repair never substitutes another image or removes the historical record.

## Limits of this investigation

No authenticated live Production database/storage connection was supplied in this workspace, so Production configuration, historical photo counts and live recovery were not verified or changed. Development and production-mode isolated tests passed; live Production validation remains a deployment prerequisite. No publish was performed.
