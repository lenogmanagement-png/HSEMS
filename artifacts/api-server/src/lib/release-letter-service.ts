import { createHash, randomBytes } from "node:crypto";
import { checkRevisionConverter, renderSignedRevision } from "./release-letter-revision";
import { loadOptionalReleaseSignature, loadReleaseSignature, releaseSignatureConfig, signatureAuthorizationSchema } from "./release-letter-signatures";
import type { Pool, PoolClient } from "pg";
import { z } from "zod/v4";
import { releaseDocument, redactedDocument, type ReleaseLetterDocument } from "./release-letter-document";
import { DRAFT_LABEL, renderReleaseLetter, watermarkIssuedPdf, TemplateUnavailable, type TemplateProvider, type TemplateBundle } from "./release-letter-pdf";

export class ReleaseError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
export type ReleaseActor = { id: number; firstName: string; lastName: string; role: string; status: string; companyType: string; department: string | null; moduleAccess: string[] | null; moduleViewOnly: string[] | null };
export function releasePermissions(user: ReleaseActor) {
  const administrator = user.role === "super_admin" || user.role === "hse_super_admin";
  const read = user.id > 0 && user.status === "approved" && (administrator || user.moduleAccess == null || user.moduleAccess.includes("hse") || (user.companyType === "lenog" && user.department === "Operation"));
  const write = read && (administrator || !user.moduleViewOnly?.includes("hse"));
  return { read, write, delete: write, approve: write, administer: read && administrator };
}
type LetterRow = { id: number; version: number; status: string; reference: string | null; document: ReleaseLetterDocument; template_snapshot: TemplateBundle["snapshot"] | null; template_pdf: Buffer | null; issued_pdf: Buffer | null; has_issued_pdf?: boolean; created_by: number; approved_by: number | null; approved_at: Date | null; issued_by: number | null; issued_at: Date | null; void_reason: string | null; created_at: Date; updated_at: Date };

export class ReleaseLetterService {
  constructor(private pool: Pick<Pool, "connect" | "query">, private templates: TemplateProvider) {}
  private permit(actor: ReleaseActor, action: "read" | "write" | "approve" | "delete" | "administer") {
    if (!releasePermissions(actor)[action]) throw new ReleaseError(403, action === "delete" ? "Deleting Release Letters requires HSE write/edit access." : action === "administer" ? "This action requires an HSE super admin." : action === "approve" ? "Your account must be approved and have HSE write/edit permission to approve this letter." : "You do not have permission for this action.");
  }
  private async deletionSchema(client: Pick<PoolClient, "query"> = this.pool) {
    // Use the relation resolved by this connection's search_path. Do not cache:
    // applying the additive migration should take effect without an API restart.
    const result = await client.query(`SELECT
      EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass('hse_release_letters') AND attname='deleted_at' AND NOT attisdropped) AS filter_ready,
      (SELECT count(*)=2 FROM pg_attribute WHERE attrelid=to_regclass('hse_release_letters') AND attname IN ('deleted_at','deleted_by') AND NOT attisdropped) AS ready`);
    return result.rows[0] as { filter_ready: boolean; ready: boolean };
  }
  private async requireDeletionSchema(client: Pick<PoolClient, "query">) {
    if (!(await this.deletionSchema(client)).ready) throw new ReleaseError(503, "Release Letter deletion setup has not been applied in this environment. Existing letters remain available.");
  }
  private async approvers(client: Pick<PoolClient, "query"> = this.pool, includeInactive = false) {
    const result = await client.query(`SELECT id,code,name,position,user_id AS "userId",active,version
      FROM hse_release_letter_approvers WHERE ($1 OR active) ORDER BY id`, [includeInactive]);
    return result.rows as { id: number; code: string; name: string; position: string; userId: number | null; active: boolean; version: number }[];
  }
  async manageApprovers(actor: ReleaseActor) {
    this.permit(actor, "administer");
    const options = await this.approvers(this.pool, true);
    const accounts = await this.pool.query(`SELECT u.id, u.first_name || ' ' || u.last_name AS name,u.status,
      EXISTS(SELECT 1 FROM sso_identities s WHERE s.user_id=u.id) AS portal_linked FROM users u
      WHERE u.id=ANY($1::integer[])`, [options.flatMap(a => a.userId ? [a.userId] : [])]);
    const claims = await this.pool.query(`SELECT l.token_hash AS "requestId",l.approver_id AS "approverId",l.claimed_by AS "userId",
      u.first_name || ' ' || u.last_name AS name FROM hse_release_letter_account_links l JOIN users u ON u.id=l.claimed_by
      WHERE l.completed_at IS NULL AND l.expires_at>now() ORDER BY l.created_at DESC`);
    return options.map(a => ({ ...a, linkedAccount: accounts.rows.find(u => u.id === a.userId) ?? null,
      pendingClaims: claims.rows.filter(c => c.approverId === a.id) }));
  }
  async updateApprover(actor: ReleaseActor, id: number, input: unknown) {
    this.permit(actor, "administer");
    const value = z.object({ name: z.string().trim().min(1).max(200), position: z.string().trim().min(1).max(150), active: z.boolean(), version: z.number().int().positive() }).strict().parse(input);
    await this.transaction(async client => {
      await client.query("SELECT pg_advisory_xact_lock(784930123)");
      const current = await client.query("SELECT * FROM hse_release_letter_approvers WHERE id=$1 FOR UPDATE", [id]);
      if (!current.rows[0] || current.rows[0].version !== value.version) throw new ReleaseError(409, "This approver changed or no longer exists. Reload the approver settings before saving.");
      if (value.active && current.rows[0].user_id) await this.ensureUniqueLink(client, id, current.rows[0].user_id);
      await client.query(`UPDATE hse_release_letter_approvers SET name=$1,position=$2,active=$3,version=version+1,updated_by=$4,updated_at=now()
        WHERE id=$5`, [value.name,value.position,value.active,actor.id,id]);
    });
    return this.manageApprovers(actor);
  }
  private async ensurePortalAccount(client: Pick<PoolClient, "query">, userId: number) {
    const result = await client.query(`SELECT u.id FROM users u JOIN sso_identities s ON s.user_id=u.id WHERE u.id=$1 AND u.status='approved'`, [userId]);
    if (!result.rowCount) throw new ReleaseError(403, "This account must sign in through LENOG LOS SSO and be approved before it can be linked.");
  }
  private async ensureUniqueLink(client: Pick<PoolClient, "query">, id: number, userId: number) {
    if ((await client.query("SELECT id FROM hse_release_letter_approvers WHERE id<>$1 AND user_id=$2 AND active", [id,userId])).rowCount)
      throw new ReleaseError(409, "This portal account is already linked to another active approver. Unlink that account first.");
  }
  async linkAccount(actor: ReleaseActor, id: number, input: unknown) {
    this.permit(actor, "administer");
    const value = z.object({ action: z.enum(["self", "unlink", "confirm"]), version: z.number().int().positive(),
      expectedUserId: z.number().int().positive().optional(), requestId: z.string().regex(/^[a-f0-9]{64}$/).optional() }).strict().parse(input);
    await this.transaction(async client => {
      await client.query("SELECT pg_advisory_xact_lock(784930123)");
      const selected = (await client.query("SELECT * FROM hse_release_letter_approvers WHERE id=$1 FOR UPDATE", [id])).rows[0];
      if (!selected || selected.version !== value.version) throw new ReleaseError(409, "This approver changed. Reload Approver Settings.");
      let userId: number | null = null;
      if (value.action === "self") {
        if (value.expectedUserId !== actor.id) throw new ReleaseError(409, "Your signed-in account changed. Reopen the confirmation.");
        userId = actor.id; // Never an ID supplied by the client.
      } else if (value.action === "confirm") {
        const request = (await client.query(`SELECT * FROM hse_release_letter_account_links
          WHERE token_hash=$1 AND approver_id=$2 AND completed_at IS NULL AND expires_at>now() FOR UPDATE`, [value.requestId,id])).rows[0];
        if (!request || !request.claimed_by || request.approver_version !== selected.version) throw new ReleaseError(409, "This invitation expired or the approver changed. Create a new invitation.");
        userId = request.claimed_by; // Captured from the approver's authenticated session.
      }
      if (userId !== null) {
        if (!selected.active) throw new ReleaseError(409, "Enable this approver before linking an account.");
        if (selected.user_id !== null && selected.user_id !== userId) throw new ReleaseError(409, "Unlink the current account before linking another account.");
        await this.ensurePortalAccount(client,userId);
        await this.ensureUniqueLink(client,id,userId);
      }
      await client.query("UPDATE hse_release_letter_approvers SET user_id=$1,version=version+1,updated_by=$2,updated_at=now() WHERE id=$3", [userId,actor.id,id]);
      await client.query("UPDATE hse_release_letter_account_links SET completed_at=now() WHERE approver_id=$1 AND completed_at IS NULL", [id]);
      await client.query(`INSERT INTO hse_release_letter_account_link_audit(approver_id,actor_id,previous_user_id,linked_user_id,action)
        VALUES($1,$2,$3,$4,$5)`, [id,actor.id,selected.user_id,userId,userId === null ? "Unlinked" : "Linked"]);
    });
    return this.manageApprovers(actor);
  }
  async inviteAccount(actor: ReleaseActor, id: number, input: unknown) {
    this.permit(actor,"administer");
    const { version } = z.object({ version: z.number().int().positive() }).strict().parse(input);
    const token = randomBytes(32).toString("hex");
    await this.transaction(async client => {
      const selected = (await client.query("SELECT * FROM hse_release_letter_approvers WHERE id=$1 FOR UPDATE", [id])).rows[0];
      if (!selected || selected.version !== version || !selected.active || selected.user_id !== null) throw new ReleaseError(409,"Reload settings and select an active, unlinked approver.");
      await client.query("UPDATE hse_release_letter_account_links SET completed_at=now() WHERE approver_id=$1 AND completed_at IS NULL", [id]);
      await client.query(`INSERT INTO hse_release_letter_account_links(token_hash,approver_id,approver_version,requested_by,expires_at)
        VALUES($1,$2,$3,$4,now()+interval '30 minutes')`, [createHash("sha256").update(token).digest("hex"),id,version,actor.id]);
    });
    return { token };
  }
  async accountInvitation(actor: ReleaseActor, token: string, claim = false) {
    this.permit(actor,"read");
    z.string().regex(/^[a-f0-9]{64}$/).parse(token);
    return this.transaction(async client => {
      const request = (await client.query(`SELECT l.*,a.name,a.active,a.version FROM hse_release_letter_account_links l
        JOIN hse_release_letter_approvers a ON a.id=l.approver_id
        WHERE l.token_hash=$1 AND l.completed_at IS NULL AND l.expires_at>now() FOR UPDATE OF l`, [createHash("sha256").update(token).digest("hex")])).rows[0];
      if (!request || !request.active || request.version !== request.approver_version) throw new ReleaseError(409,"This account invitation expired or changed. Ask an HSE administrator for a new invitation.");
      if (claim) {
        await this.ensurePortalAccount(client,actor.id);
        if (request.claimed_by && request.claimed_by !== actor.id) throw new ReleaseError(409,"This invitation was already accepted by another account.");
        await client.query("UPDATE hse_release_letter_account_links SET claimed_by=$1 WHERE token_hash=$2",[actor.id,request.token_hash]);
      }
      return { approverName: request.name, userId: actor.id, userName: `${actor.firstName} ${actor.lastName}`.trim(), claimed: claim || request.claimed_by === actor.id };
    });
  }
  private async resolveApprover(document: ReleaseLetterDocument, client: Pick<PoolClient, "query"> = this.pool) {
    if (!document.approverRecordId && !document.approverId) return document; // Historical manual snapshots remain readable.
    const options = await this.approvers(client);
    const approver = document.approverRecordId
      ? options.find(p => p.id === document.approverRecordId)
      : options.find(p => p.userId === document.approverId);
    // An unmatched historical Users ID is retained for reading; new configured selections must be valid.
    if (!approver && !document.approverRecordId) return document;
    if (!approver) throw new ReleaseError(400, "Select an active Release Letter approver from the configured options.");
    return { ...document, approverRecordId: approver.id, approverId: approver.userId, approverName: approver.name, approverPosition: approver.position };
  }
  async config(actor: ReleaseActor) {
    this.permit(actor, "read");
    const check = await this.pool.query("SELECT to_regclass('hse_release_letters') IS NOT NULL AS ready, to_regclass('hse_release_letter_approvers') IS NOT NULL AS approvers_ready");
    const deletion = await this.deletionSchema();
    let revisionConverterError: string | null = null;
    try { await checkRevisionConverter(); } catch (error) { revisionConverterError = (error as Error).message; }
    return { signatureIntegrationVersion: "signed-revisions-v1", revisionsReady: await this.revisionSchema(), revisionConverterError, ...await this.templates.config(), signatures: await releaseSignatureConfig(), deletionReady: deletion.ready, approversReady: check.rows[0].approvers_ready, approvers: check.rows[0].approvers_ready ? await this.approvers() : [], databaseReady: check.rows[0].ready, permissions: { ...releasePermissions(actor), delete: releasePermissions(actor).delete && deletion.ready }, effectivePeriodConvention: "inclusive_calendar_days" };
  }
  private async transaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try { await client.query("BEGIN"); const result = await fn(client); await client.query("COMMIT"); return result; }
    catch (error) {
      await client.query("ROLLBACK");
      const databaseError = error as { code?: string; constraint?: string };
      if (databaseError.code === "23505" && databaseError.constraint === "hse_release_letters_reference_key") {
        throw new ReleaseError(409, "This Running Number (Reference) is already in use. Enter a unique reference number.");
      }
      throw error;
    }
    finally { client.release(); }
  }
  private async row(client: Pick<PoolClient, "query">, id: number, lock = false, includeDeleted = false): Promise<LetterRow> {
    const filterDeleted = !includeDeleted && (await this.deletionSchema(client)).filter_ready;
    const result = await client.query(`SELECT * FROM hse_release_letters WHERE id=$1${filterDeleted ? " AND deleted_at IS NULL" : ""}${lock ? " FOR UPDATE" : ""}`, [id]);
    if (!result.rows[0]) throw new ReleaseError(404, "Release letter not found.");
    return result.rows[0];
  }
  private shape(row: LetterRow, fullIc: boolean) {
    const { template_pdf, issued_pdf, template_snapshot, ...rest } = row;
    const { approvalSignature: _privateSignature, ...publicDocument } = row.document;
    const document = { ...publicDocument, approverName: row.document.approverName ?? "", approverPosition: row.document.approverPosition ?? "", runningNumber: row.reference ?? row.document.runningNumber ?? "" };
    return { ...rest, document: fullIc ? document : redactedDocument(document), templateVersion: template_snapshot?.version ?? null, hasIssuedPdf: row.has_issued_pdf ?? !!issued_pdf };
  }
  private async audit(client: Pick<PoolClient, "query">, actor: ReleaseActor, id: number, event: string, details: unknown) {
    await client.query("INSERT INTO hse_release_letter_audit(letter_id,actor_id,actor_name,event,details) VALUES($1,$2,$3,$4,$5::jsonb)", [id, actor.id, `${actor.firstName} ${actor.lastName}`.trim(), event, JSON.stringify(details)]);
  }
  async list(actor: ReleaseActor, search: string, status: string, page: number) {
    this.permit(actor, "read");
    if (search.length > 200) throw new ReleaseError(400, "Search is too long.");
    // ICs are neither searchable nor returned on the register surface.
    const pattern = `%${search.replace(/[\\%_]/g, "\\$&")}%`;
    const deletion = await this.deletionSchema();
    const where = `${deletion.filter_ready ? "deleted_at IS NULL AND " : ""}($1='' OR reference ILIKE $2 OR EXISTS (SELECT 1 FROM jsonb_array_elements(document->'manpower') p WHERE p->>'fullName' ILIKE $2 OR p->>'position' ILIKE $2)) AND ($3='' OR status=$3)`;
    const parameters = [search, pattern, status];
    const rows = await this.pool.query(`SELECT id,version,status,reference,document,template_snapshot,created_by,approved_by,approved_at,issued_by,issued_at,void_reason,created_at,updated_at,issued_pdf IS NOT NULL AS has_issued_pdf FROM hse_release_letters WHERE ${where} ORDER BY created_at DESC,id DESC LIMIT 25 OFFSET $4`, [...parameters, (page - 1) * 25]);
    const count = await this.pool.query(`SELECT count(*)::int AS total FROM hse_release_letters WHERE ${where}`, parameters);
    return { letters: rows.rows.map(row => this.shape(row, false)), total: count.rows[0].total, page, pageSize: 25 };
  }
  private async approvalEligibility(actor: ReleaseActor, row: LetterRow, submittedBy: number, client: Pick<PoolClient, "query"> = this.pool, selectedForApproval = false) {
    const denied = (reason: string, status = 403) => ({ allowed: false, reason, status, superAdminOverride: false });
    if (row.status !== "Pending Approval") return denied("Only Pending Approval letters can be approved.", 409);
    if (!releasePermissions(actor).approve) return denied("Your account must be approved and have HSE write/edit permission to approve this letter.");
    if (actor.id === row.created_by || actor.id === submittedBy) return denied("You created or submitted this letter. You cannot approve your own submission; a different selected approver is required.");
    // Selection is resolved through an explicit account ID. Names never authorize.
    const superAdminOverride = actor.role === "super_admin";
    const selected = row.document.approverRecordId ? (await this.approvers(client)).find(a => a.id === row.document.approverRecordId) : null;
    if ((!superAdminOverride || selectedForApproval) && row.document.approverRecordId && !selected) return denied("The selected approver is inactive or unavailable. Return the letter to Draft and select an active approver.");
    if (superAdminOverride && !selectedForApproval && !(await this.approvers(client)).length) return denied("No active authorized document signatories are configured.");
    const selectedId = selected ? selected.userId : row.document.approverId;
    if (!superAdminOverride && !selectedId) return denied("The selected approver has no linked portal account ID. An HSE administrator must verify and link the account in Approver Settings.");
    if (!superAdminOverride && selectedId !== actor.id) return denied("Your portal account is not linked to this approver (account ID mismatch).");
    const config = await this.templates.config();
    if (!config.ready) return denied(config.blockers.join(" ") || "Official Release Letter templates are unavailable.", 503);
    if ((!superAdminOverride || selectedForApproval) && config.requiresRunningNumber && !row.document.approverRecordId) return denied("Select a configured Release Letter approver before approval. Return this letter to Draft to update it.", 400);
    if (config.requiresRunningNumber && !row.reference) return denied("Enter a Running Number before approval. Return this letter to Draft to update it.", 400);
    if (config.requiresRunningNumber && (!superAdminOverride || selectedForApproval)) {
      try {
        if (superAdminOverride) await loadOptionalReleaseSignature(row.document,selected?.code);
        else await loadReleaseSignature(selected ? { approverName: selected.name, approverPosition: selected.position } : row.document);
      }
      catch (error) { return denied((error as Error).message, 503); }
    }
    return { allowed: true, reason: null, status: 200, superAdminOverride };
  }
  async detail(actor: ReleaseActor, id: number) {
    this.permit(actor, "read");
    const row = await this.row(this.pool, id);
    const history = await this.pool.query("SELECT id,actor_id,actor_name,event,details,created_at FROM hse_release_letter_audit WHERE letter_id=$1 ORDER BY id", [id]);
    const submittedBy = [...history.rows].reverse().find(entry => entry.event === "Submitted")?.actor_id ?? row.created_by;
    return { approval: { ...await this.approvalEligibility(actor, row, submittedBy), userId: actor.id }, originalPdfSha256: releasePermissions(actor).write && row.issued_pdf ? createHash("sha256").update(row.issued_pdf).digest("hex") : null, signatureAuthorizationRecordedAtIssue: history.rows.some(entry => entry.event === "Issued" && entry.details?.signature), ...this.shape(row, releasePermissions(actor).write), submitted_by: submittedBy, revisions: await this.revisions(this.pool, id), audit: history.rows };
  }
  private async revisionSchema(client: Pick<PoolClient, "query"> = this.pool) {
    return (await client.query("SELECT to_regclass('hse_release_letter_signed_revisions') IS NOT NULL AS ready")).rows[0].ready as boolean;
  }
  private async revisions(client: Pick<PoolClient, "query">, id: number) {
    if (!await this.revisionSchema(client)) return [];
    return (await client.query(`SELECT id,revision,sha256,original_sha256,authorization_reference,reason,signatory_name,signatory_position,created_by,created_at
      FROM hse_release_letter_signed_revisions WHERE letter_id=$1 ORDER BY revision`, [id])).rows;
  }
  async generateSignedRevision(actor: ReleaseActor, id: number, input: unknown) {
    this.permit(actor, "administer");
    const value = z.object({ version: z.number().int().positive(), expectedRevision: z.number().int().min(0), reason: z.string().trim().min(3).max(2000), signatureAuthorization: signatureAuthorizationSchema }).strict().parse(input);
    return this.transaction(async client => {
      const row = await this.row(client, id, true);
      if (!await this.revisionSchema(client)) throw new ReleaseError(503, "Signed revision database setup is required. Apply migration 007; original PDFs remain available.");
      if (row.version !== value.version) throw new ReleaseError(409, "This letter changed. Reload before generating a signed revision.");
      if (row.status !== "Issued" || !row.issued_pdf || !row.reference || !row.approved_by || !row.approved_at) throw new ReleaseError(409, "Only an issued letter with its retained original PDF and recorded approval can receive a signed revision.");
      const revisions = await this.revisions(client, id);
      const latest = revisions.at(-1)?.revision ?? 0;
      if (latest !== value.expectedRevision) throw new ReleaseError(409, "A signed revision was already created. Reload and review it before requesting another revision.");
      const signedAtIssue = await client.query("SELECT 1 FROM hse_release_letter_audit WHERE letter_id=$1 AND event='Issued' AND details->'signature' IS NOT NULL LIMIT 1", [id]);
      if (signedAtIssue.rowCount) throw new ReleaseError(409, "The original was already signed during issuance. Review its original PDF; another handwritten signature will not be overlaid.");
      // Use historical name/designation only. Never refresh from today's roster or
      // signatory dropdown, and allow pre-configuration records without record IDs.
      const signature = await loadReleaseSignature(row.document);
      const revision = latest + 1; const timestamp = new Date();
      const rendered = await renderSignedRevision(row.issued_pdf, row.document, signature, revision, timestamp);
      const originalSha256 = createHash("sha256").update(row.issued_pdf).digest("hex");
      const sha256 = createHash("sha256").update(rendered.bytes).digest("hex");
      const saved = await client.query(`INSERT INTO hse_release_letter_signed_revisions
        (letter_id,revision,pdf,sha256,original_sha256,authorization_reference,reason,signature_sha256,signatory_name,signatory_position,created_by,created_at)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id,revision,sha256,created_at`,
        [id,revision,rendered.bytes,sha256,originalSha256,value.signatureAuthorization.reference,value.reason,signature.sha256,row.document.approverName,row.document.approverPosition,actor.id,timestamp]);
      await this.audit(client, actor, id, "Signed Revision Generated", { revision, revisionId: saved.rows[0].id, reference: row.reference, originalSha256, sha256, authorizationReference: value.signatureAuthorization.reference, confirmed: true, reason: value.reason, signatoryName: row.document.approverName, signatoryPosition: row.document.approverPosition, signatureFile: signature.filename, signatureSha256: signature.sha256, responsibleUser: actor.id, timestamp: timestamp.toISOString(), placement: rendered.placement });
      // The original letter row (including version, dates and bytes) is untouched.
      return saved.rows[0];
    });
  }
  async remove(actor: ReleaseActor, id: number, version: number) {
    this.permit(actor, "delete");
    return this.transaction(async client => {
      await this.requireDeletionSchema(client);
      const previous = await this.row(client, id, true);
      if (previous.version !== version) throw new ReleaseError(409, "This letter changed. Reload it before deleting.");
      if (!["Draft", "Voided"].includes(previous.status)) throw new ReleaseError(409, "Only Draft or Voided Release Letters can be deleted.");
      const result = await client.query("UPDATE hse_release_letters SET deleted_at=now(),deleted_by=$2,version=version+1,updated_at=now() WHERE id=$1 RETURNING version", [id, actor.id]);
      await this.audit(client, actor, id, "Deleted", { version: result.rows[0].version, reference: previous.reference, status: previous.status });
      return { id, deleted: true };
    });
  }
  // Recovery retains the original status, documents and reference reservation.
  async restore(actor: ReleaseActor, id: number, version: number) {
    if (!releasePermissions(actor).administer) throw new ReleaseError(403, "Restoring Release Letters requires an HSE administrator.");
    return this.transaction(async client => {
      await this.requireDeletionSchema(client);
      const previous = await this.row(client, id, true, true);
      if (previous.version !== version) throw new ReleaseError(409, "This letter changed. Reload it before restoring.");
      const result = await client.query("UPDATE hse_release_letters SET deleted_at=NULL,deleted_by=NULL,version=version+1,updated_at=now() WHERE id=$1 AND deleted_at IS NOT NULL RETURNING *", [id]);
      if (!result.rowCount) throw new ReleaseError(409, "This letter is not deleted.");
      await this.audit(client, actor, id, "Restored", { version: result.rows[0].version, reference: previous.reference, status: previous.status });
      return this.shape(result.rows[0], true);
    });
  }
  async manpower(actor: ReleaseActor, search: string) {
    this.permit(actor, "write");
    const rows = await this.pool.query("SELECT id,name AS \"fullName\",nric AS \"icNumber\",position FROM hse_manpower_database WHERE archived_at IS NULL AND ($1='' OR name ILIKE $2) ORDER BY name,id LIMIT 50", [search, `%${search.replace(/[\\%_]/g, "\\$&")}%`]);
    return rows.rows;
  }
  private async validateSources(client: PoolClient, document: ReleaseLetterDocument) {
    const ids = [...new Set(document.manpower.map(person => person.sourceId).filter((id): id is number => id != null))];
    if (!ids.length) return;
    const rows = await client.query("SELECT id FROM hse_manpower_database WHERE id=ANY($1::int[])", [ids]);
    if (rows.rowCount !== ids.length) throw new ReleaseError(400, "A selected manpower record no longer exists. Use a valid record or manual entry.");
  }
  async save(actor: ReleaseActor, input: unknown, id?: number, version?: number) {
    this.permit(actor, "write");
    const document = await this.resolveApprover(releaseDocument(input));
    return this.transaction(async client => {
      await this.validateSources(client, document);
      // Serialize reference reservation and automatic issuance in the same order.
      await client.query("SELECT pg_advisory_xact_lock(784930123)");
      let row: LetterRow;
      if (id == null) {
        row = (await client.query("INSERT INTO hse_release_letters(document,created_by,reference) VALUES($1::jsonb,$2,$3) RETURNING *", [JSON.stringify(document), actor.id, document.runningNumber || null])).rows[0];
        await this.audit(client, actor, row.id, "Created", { version: row.version, after: redactedDocument(document) });
      } else {
        const previous = await this.row(client, id, true);
        if (previous.version !== version) throw new ReleaseError(409, "This letter changed. Reload it before saving.");
        if (previous.status !== "Draft") throw new ReleaseError(409, "Only drafts can be edited. Return an unissued letter to Draft first.");
        row = (await client.query("UPDATE hse_release_letters SET document=$1::jsonb,reference=$3,version=version+1,updated_at=now() WHERE id=$2 RETURNING *", [JSON.stringify(document), id, document.runningNumber || null])).rows[0];
        await this.audit(client, actor, id, "Edited", { version: row.version, before: redactedDocument(previous.document), after: redactedDocument(document), icChangedPersonnel: document.manpower.map((p, i) => p.icNumber !== previous.document.manpower[i]?.icNumber ? i + 1 : null).filter(Boolean) });
      }
      return this.shape(row, true);
    });
  }
  async transition(actor: ReleaseActor, id: number, action: "submit" | "approve" | "issue" | "return" | "void", version: number, reason?: string, signatureAuthorization?: unknown, superAdminOverrideConfirmed = false, documentSignatoryId?: number) {
    this.permit(actor, action === "approve" ? "approve" : action === "issue" || action === "void" ? "administer" : "write");
    if (documentSignatoryId !== undefined && (action !== "approve" || actor.role !== "super_admin")) throw new ReleaseError(403,"Only System Super Admin may select a document signatory during approval.");
    return this.transaction(async client => {
      if (action === "issue") await client.query("SELECT pg_advisory_xact_lock(784930123)");
      const previous = await this.row(client, id, true);
      if (previous.version !== version) throw new ReleaseError(409, "This letter changed. Reload it before continuing.");
      let signatureAudit: Record<string, unknown> | undefined;
      let status: string; let event: string; let extra: Record<string, unknown> = {};
      if (action === "submit") {
        if (previous.status !== "Draft") throw new ReleaseError(409, "Only drafts can be submitted.");
        status = "Pending Approval"; event = "Submitted";
      } else if (action === "return") {
        if (!["Pending Approval", "Approved"].includes(previous.status)) throw new ReleaseError(409, "Only pending or approved, unissued letters can return to Draft.");
        if (previous.status === "Approved") this.permit(actor, "administer");
        if (!reason?.trim()) throw new ReleaseError(400, "A reason is required.");
        status = "Draft"; event = "Returned to Draft";
        extra = { approved_by: null, approved_at: null, template_snapshot: null, template_pdf: null };
      } else if (action === "approve") {
        if (previous.status !== "Pending Approval") throw new ReleaseError(409, "Only Pending Approval letters can be approved.");
        const submission = await client.query("SELECT actor_id FROM hse_release_letter_audit WHERE letter_id=$1 AND event='Submitted' ORDER BY id DESC LIMIT 1", [id]);
        const submittedBy = submission.rows[0]?.actor_id ?? previous.created_by;
        // Evaluate separation/permission checks before accepting an on-behalf selection.
        const initialEligibility = await this.approvalEligibility(actor,previous,submittedBy,client);
        if (!initialEligibility.allowed) throw new ReleaseError(initialEligibility.status,initialEligibility.reason!);
        const override=initialEligibility.superAdminOverride;
        if (override && !superAdminOverrideConfirmed) throw new ReleaseError(400,"Confirm that you are approving using Super Admin authority. This action will be recorded as an administrative override.");
        if (override && !documentSignatoryId) throw new ReleaseError(400,"Select an active authorized document signatory before approval.");
        const recordId=override ? documentSignatoryId : previous.document.approverRecordId;
        if (recordId) await client.query("SELECT id FROM hse_release_letter_approvers WHERE id=$1 FOR SHARE",[recordId]);
        let document: ReleaseLetterDocument;
        if (override) {
          const selected=(await this.approvers(client)).find(a => a.id===documentSignatoryId);
          if (!selected) throw new ReleaseError(400,"Select an active authorized document signatory from Approver Settings.");
          const { approvalSignature: _oldSignature,approvalSignatureConfigured: _oldSignatureConfigured,...saved }=previous.document;
          document={ ...saved,approverRecordId: selected.id,approverId: selected.userId,approverName: selected.name,approverPosition: selected.position };
        } else document=await this.resolveApprover(previous.document,client);
        const eligibility=await this.approvalEligibility(actor,{ ...previous,document },submittedBy,client,true);
        if (!eligibility.allowed) throw new ReleaseError(eligibility.status,eligibility.reason!);
        const config=await this.templates.config();
        if (!config.ready) throw new TemplateUnavailable(config.blockers.join(" "));
        const bundle=await this.templates.get(previous.document.template);
        if (bundle.snapshot.format === "docx-v1") {
          if (!previous.reference) throw new ReleaseError(400, "Enter a Running Number before approval. Automatic numbering has not been configured for the uploaded DOCX templates.");
          if (!document.approverRecordId) throw new ReleaseError(400, "Select a configured Release Letter approver before approval.");
        }
        if (bundle.snapshot.format === "docx-v1") {
          const signature=override ? await loadOptionalReleaseSignature(document,(await this.approvers(client)).find(a => a.id===document.approverRecordId)?.code) : await loadReleaseSignature(document);
          document={ ...document,approvalSignatureConfigured: !!signature,approvalSignature: signature ? { filename: signature.filename,sha256: signature.sha256,width: signature.width,height: signature.height,imageBase64: signature.bytes.toString("base64") } : undefined };
        }
        await renderReleaseLetter(bundle, document, previous.reference, DRAFT_LABEL);
        status = "Approved"; event = eligibility.superAdminOverride ? "Super Admin Approval on Behalf of Selected Signatory" : "Approved";
        extra = { document, approved_by: actor.id, approved_at: new Date(), template_snapshot: bundle.snapshot, template_pdf: bundle.pdf };
      } else if (action === "issue") {
        if (previous.status !== "Approved") throw new ReleaseError(409, "Only approved letters can be issued.");
        const bundle = { snapshot: previous.template_snapshot!, pdf: previous.template_pdf! };
        if (bundle.snapshot.format === "docx-v1" && !previous.reference) throw new ReleaseError(400, "Enter a Running Number before approval. Automatic numbering has not been configured for the uploaded DOCX templates.");
        const period = previous.document.letterDate.slice(2, 7).replace("-", "");
        const series = bundle.snapshot.referencePrefix + (bundle.snapshot.sequenceMode === "monthly" ? `:${period}` : "");
        let reference = previous.reference;
        if (!reference) {
          // Manual entries may reserve numbers in the automatic format. Skip
          // those reservations, including voided letters, rather than reuse them.
          do {
            const count = await client.query("INSERT INTO hse_release_letter_counters(series,value) VALUES($1,1) ON CONFLICT(series) DO UPDATE SET value=hse_release_letter_counters.value+1 RETURNING value", [series]);
            reference = `${bundle.snapshot.referencePrefix}-${period}_${String(count.rows[0].value).padStart(3, "0")}`;
          } while ((await client.query("SELECT 1 FROM hse_release_letters WHERE reference=$1", [reference])).rowCount);
        }
        let signature;
        if (bundle.snapshot.format === "docx-v1") {
          if (!previous.approved_by || !previous.approved_at) throw new ReleaseError(409, "A recorded workflow approval is required before signing and issuance.");
          const configured=(await this.approvers(client)).find(a => a.id===previous.document.approverRecordId);
          if (!configured || configured.name!==previous.document.approverName || configured.position!==previous.document.approverPosition) throw new ReleaseError(409,"The approved signatory configuration has changed or is inactive. Return the unissued letter to Draft and obtain approval again.");
          if (previous.document.approvalSignatureConfigured !== false) {
            const authorization = signatureAuthorizationSchema.safeParse(signatureAuthorization);
            if (!authorization.success) throw new ReleaseError(400, "Documented signatory authorization is required. Enter its reference and confirm it permits applying this signature to this approved letter.");
            // Recheck current eligibility without rewriting the approved document snapshot.
            const retained = previous.document.approvalSignature;
            signature = retained ? { bytes: Buffer.from(retained.imageBase64, "base64"), width: retained.width, height: retained.height, sha256: retained.sha256, filename: retained.filename } : await loadReleaseSignature(previous.document);
            if (createHash("sha256").update(signature.bytes).digest("hex") !== signature.sha256) throw new ReleaseError(409, "The saved approval signature failed its integrity check. Contact an HSE administrator.");
            signatureAudit = { authorizationReference: authorization.data.reference, confirmed: true, authorizedBy: actor.id, signatoryRecordId: configured.id, signatoryName: configured.name, signatoryPosition: configured.position, signatureFile: signature.filename, signatureSha256: signature.sha256, approvedVersion: previous.version, approvedBy: previous.approved_by, approvedAt: previous.approved_at };
          }
        }
        const pdf = await renderReleaseLetter(bundle, previous.document, reference, undefined, signature);
        status = "Issued"; event = "Issued"; extra = { reference, issued_pdf: pdf, issued_at: new Date(), issued_by: actor.id };
      } else {
        if (previous.status === "Voided") throw new ReleaseError(409, "This letter is already voided.");
        if (!reason?.trim()) throw new ReleaseError(400, "A void reason is required.");
        status = "Voided"; event = "Voided"; extra = { void_reason: reason.trim() };
      }
      const assignments = ["status=$1", "version=version+1", "updated_at=now()"];
      const parameters: unknown[] = [status];
      for (const [key, value] of Object.entries(extra)) {
        parameters.push((key === "template_snapshot" || key === "document") && value ? JSON.stringify(value) : value);
        assignments.push(`${key}=$${parameters.length}${(key === "template_snapshot" || key === "document") ? "::jsonb" : ""}`);
      }
      parameters.push(id);
      const row: LetterRow = (await client.query(`UPDATE hse_release_letters SET ${assignments.join(",")} WHERE id=$${parameters.length} RETURNING *`, parameters)).rows[0];
      await this.audit(client, actor, id, event, { version: row.version, from: previous.status, to: status, reason: reason?.trim() || null, reference: row.reference, templateVersion: row.template_snapshot?.version ?? null, ...(action === "approve" ? { action: event, systemApprovalActor: { userId: actor.id, name: `${actor.firstName} ${actor.lastName}`.trim(), role: actor.role }, documentSignatory: { approverRecordId: row.document.approverRecordId ?? null, linkedPortalUserId: row.document.approverId ?? null, name: row.document.approverName, position: row.document.approverPosition }, administrativeOverride: actor.role === "super_admin", actualApproverName: `${actor.firstName} ${actor.lastName}`.trim(), selectedApproverUserId: row.document.approverId ?? null, approverRecordId: row.document.approverRecordId ?? null, authenticatedPortalUserId: actor.id, approverId: actor.id, approverName: row.document.approverName, approverPosition: row.document.approverPosition, approvedAt: row.approved_at, signatureSha256: row.document.approvalSignature?.sha256 ?? null } : {}), ...(signatureAudit ? { signature: signatureAudit } : {}) });
      return this.shape(row, true);
    });
  }
  async preview(actor: ReleaseActor, input: unknown) {
    this.permit(actor, "write");
    const document = await this.resolveApprover(releaseDocument(input));
    return renderReleaseLetter(await this.templates.get(document.template), document, document.runningNumber || null, DRAFT_LABEL);
  }
  async pdf(actor: ReleaseActor, id: number, purpose: "preview" | "download" | "print", revision?: number) {
    this.permit(actor, "write");
    // The row lock makes export and void serialize: an export cannot read an
    // unvoided snapshot after the void has already committed.
    return this.transaction(async client => {
      const row = await this.row(client, id, true);
      if (purpose !== "preview" && !row.issued_pdf) throw new ReleaseError(409, "Download and print are available after issuance.");
      let bytes: Buffer;
      if (revision != null) {
        if (!row.issued_pdf || !await this.revisionSchema(client)) throw new ReleaseError(404, "Signed revision not found.");
        const saved = await client.query("SELECT pdf FROM hse_release_letter_signed_revisions WHERE letter_id=$1 AND revision=$2", [id, revision]);
        if (!saved.rows[0]) throw new ReleaseError(404, "Signed revision not found.");
        bytes = row.status === "Voided" ? await watermarkIssuedPdf(saved.rows[0].pdf, "VOIDED") : saved.rows[0].pdf;
      }
      else if (row.issued_pdf) bytes = row.status === "Voided" ? await watermarkIssuedPdf(row.issued_pdf, "VOIDED") : row.issued_pdf;
      else {
        const bundle = row.template_pdf && row.template_snapshot ? { pdf: row.template_pdf, snapshot: row.template_snapshot } : await this.templates.get(row.document.template);
        bytes = await renderReleaseLetter(bundle, row.document, row.reference, row.status === "Voided" ? "VOIDED - NOT ISSUED" : DRAFT_LABEL);
      }
      await this.audit(client, actor, id, `PDF ${purpose}`, { version: row.version, reference: row.reference, status: row.status, revision: revision ?? null });
      return { bytes, filename: `${row.reference ?? `Draft-${row.id}`}${revision != null ? `-SIGNED-REV-${revision}` : ""}${row.status === "Voided" ? "-VOIDED" : ""}.pdf` };
    });
  }
}
