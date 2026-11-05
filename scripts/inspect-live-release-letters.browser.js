// Paste into the browser console while signed into the published LENOG app.
// Read-only requests only. Outputs no manpower data, credentials or PDF bytes.
(async () => {
  if (location.origin !== "https://hse-management-system.replit.app") {
    throw new Error("Run this only in the actual published LENOG app, not Development.");
  }
  const get = async url => {
    const response = await fetch(url, { credentials: "same-origin", cache: "no-store" });
    if (!response.ok) throw new Error(`LIVE inspection failed: HTTP ${response.status} for ${url}. Sign in with an authorized HSE administrator account.`);
    return response.json();
  };
  const base = "/api/hse/release-letters";
  const config = await get(`${base}/config`);
  const report = {
    origin: location.origin,
    inspectedAt: new Date().toISOString(),
    backendIntegration: config.signatureIntegrationVersion ?? "Not reported by deployed backend",
    revisionsReady: config.revisionsReady ?? "Not reported",
    revisionConverterError: config.revisionConverterError ?? null,
    signatures: config.signatures ?? "Not reported",
    permissions: config.permissions,
    records: [],
  };
  for (const reference of ["2026/LSB/HSE/219", "2026/LSB/HSE/221", "2026/LSB/HSE/223", "2026/LSB/HSE/224"]) {
    const listing = await get(`${base}?search=${encodeURIComponent(reference)}&status=&page=1`);
    const record = listing.letters.find(letter => letter.reference === reference);
    if (!record) { report.records.push({ reference, found: false }); continue; }
    const detail = await get(`${base}/${record.id}`);
    report.records.push({ reference, found: true, id: detail.id, status: detail.status,
      signatory: detail.document.approverName, designation: detail.document.approverPosition,
      hasOriginalPdf: detail.hasIssuedPdf, originalPdfSha256: detail.originalPdfSha256 ?? null,
      signatureAuthorizationRecordedAtIssue: detail.signatureAuthorizationRecordedAtIssue ?? null,
      signedRevisions: (detail.revisions ?? []).map(revision => ({ revision: revision.revision,
        sha256: revision.sha256, originalSha256: revision.original_sha256,
        responsibleUser: revision.created_by, createdAt: revision.created_at })),
    });
  }
  console.log(JSON.stringify(report, null, 2));
  return report;
})();
