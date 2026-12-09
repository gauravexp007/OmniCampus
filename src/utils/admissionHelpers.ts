import { AdmissionCandidate } from '../types';
import { parseTimestampMs } from './timeHelpers';

const VALID_STAGES: ReadonlySet<AdmissionCandidate['stage']> = new Set([
  'Applied',
  'Reviewing',
  'Interview Scheduled',
  'Offered',
  'Enrolled',
]);

export interface DeletedAdmissionTombstone {
  id: string;
  admissionId?: string;
  googleFormResponseId?: string;
  email?: string;
  candidateName?: string;
  deletedBy?: string;
  deletedAt: string;
}

export interface DeletedAdmissionMatcher {
  admissionIds: Set<string>;
  responseIds: Set<string>;
  emails: Set<string>;
}

export function isApprovingCandidateEmailValid(email?: unknown): boolean {
  const clean = String(email || '').trim().toLowerCase();
  return (
    Boolean(clean) &&
    clean !== 'not-provided@email.com' &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)
  );
}

export function normalizeAdmissionEmail(email?: unknown): string {
  const clean = String(email || '').trim().toLowerCase();
  return isApprovingCandidateEmailValid(clean) ? clean : '';
}

export function extractResponseIdFromAdmissionId(admissionId?: unknown): string {
  const id = String(admissionId || '').trim();
  if (!id.startsWith('gform-') || id.startsWith('gform-stu-')) return '';
  return id.slice('gform-'.length).trim();
}

export function buildGoogleFormAdmissionDocId(responseId: string): string {
  const cleaned = String(responseId || '')
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 80);
  return `gform-${cleaned}`;
}

export function buildDeletedAdmissionTombstoneId(input: {
  admissionId?: string;
  googleFormResponseId?: string;
  email?: string;
}): string {
  const respId =
    String(input.googleFormResponseId || '').trim() ||
    extractResponseIdFromAdmissionId(input.admissionId);
  const admId = String(input.admissionId || '').trim();
  const email = normalizeAdmissionEmail(input.email);
  const baseKey = respId
    ? `resp-${respId}`
    : admId
    ? `adm-${admId}`
    : email
    ? `email-${email}`
    : `del-${Date.now()}`;
  const sanitized = baseKey.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 110);
  return `del-${sanitized || Date.now()}`;
}

export function buildDeletedAdmissionMatcher(
  tombstones: DeletedAdmissionTombstone[] | undefined | null
): DeletedAdmissionMatcher {
  const admissionIds = new Set<string>();
  const responseIds = new Set<string>();
  const emails = new Set<string>();

  if (!Array.isArray(tombstones)) {
    return { admissionIds, responseIds, emails };
  }

  for (const item of tombstones) {
    if (!item || typeof item !== 'object') continue;
    const admId = String(item.admissionId || '').trim();
    if (admId) {
      admissionIds.add(admId);
      const inferredResp = extractResponseIdFromAdmissionId(admId);
      if (inferredResp) responseIds.add(inferredResp);
    }

    const respId = String(item.googleFormResponseId || '').trim();
    if (respId) {
      responseIds.add(respId);
      const sanitizedResp = respId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80);
      if (sanitizedResp) {
        responseIds.add(sanitizedResp);
        admissionIds.add(`gform-${sanitizedResp}`);
      }
    }

    const email = normalizeAdmissionEmail(item.email);
    if (email) {
      emails.add(email);
    }
  }

  return { admissionIds, responseIds, emails };
}

export function isSubmissionDeleted(
  submission: { responseId?: string; email?: string },
  matcher: DeletedAdmissionMatcher
): boolean {
  const rawRespId = String(submission.responseId || '').trim();
  if (rawRespId) {
    if (matcher.responseIds.has(rawRespId)) return true;
    const sanitizedResp = rawRespId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80);
    if (sanitizedResp && matcher.responseIds.has(sanitizedResp)) return true;
    if (sanitizedResp && matcher.admissionIds.has(`gform-${sanitizedResp}`)) return true;
  }

  const cleanEmail = normalizeAdmissionEmail(submission.email);
  if (cleanEmail && matcher.emails.has(cleanEmail)) return true;

  return false;
}

export function isCandidateDeleted(
  candidate: Partial<AdmissionCandidate> | { id?: string; googleFormResponseId?: string; email?: string },
  matcher: DeletedAdmissionMatcher
): boolean {
  const id = String(candidate.id || '').trim();
  if (id) {
    if (matcher.admissionIds.has(id)) return true;
    const inferredResp = extractResponseIdFromAdmissionId(id);
    if (inferredResp && matcher.responseIds.has(inferredResp)) return true;
  }

  const rawRespId = String(candidate.googleFormResponseId || '').trim();
  if (rawRespId) {
    if (matcher.responseIds.has(rawRespId)) return true;
    const sanitizedResp = rawRespId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80);
    if (sanitizedResp && matcher.responseIds.has(sanitizedResp)) return true;
  }

  const cleanEmail = normalizeAdmissionEmail(candidate.email);
  if (cleanEmail && matcher.emails.has(cleanEmail)) return true;

  return false;
}

/**
 * Safely normalizes an admissions document loaded from Firestore or localStorage.
 * Returns null for empty/corrupt stub documents so missing fields never crash `.toLowerCase()`.
 */
export function normalizeAdmissionCandidate(
  rawInput: unknown,
  fallbackId?: string
): AdmissionCandidate | null {
  if (!rawInput || typeof rawInput !== 'object') return null;
  const raw = rawInput as Record<string, unknown>;
  const id = String(raw.id || fallbackId || '').trim();
  if (!id) return null;

  const rawName = String(raw.candidateName || raw.name || '').trim();
  const rawEmail = String(raw.email || '').trim();
  const rawAppNo = String(raw.applicationNo || raw.enrollmentNo || '').trim();
  const rawResponseId = String(raw.googleFormResponseId || '').trim();

  // Drop empty/orphan stub docs (e.g. a partial merge onto a deleted document ID)
  if (!rawName && !rawEmail && !rawAppNo && !rawResponseId) {
    return null;
  }

  const rawStage = String(raw.stage || '').trim() as AdmissionCandidate['stage'];
  const stage: AdmissionCandidate['stage'] = VALID_STAGES.has(rawStage) ? rawStage : 'Applied';

  const appliedDate =
    String(raw.appliedDate || '').trim() ||
    (typeof raw.submittedAt === 'string' && raw.submittedAt.includes('T')
      ? raw.submittedAt.split('T')[0]
      : new Date().toISOString().split('T')[0]);

  const source: AdmissionCandidate['source'] =
    raw.source === 'Google Form' || Boolean(rawResponseId) || id.startsWith('gform-')
      ? 'Google Form'
      : 'Manual';

  return {
    ...(raw as Partial<AdmissionCandidate>),
    id,
    applicationNo: rawAppNo || `ADM-${id.replace(/[^a-zA-Z0-9]/g, '').slice(-5).toUpperCase() || '00000'}`,
    candidateName: rawName || 'Unnamed Applicant',
    email: rawEmail,
    phone: String(raw.phone || '').trim(),
    address: raw.address != null ? String(raw.address).trim() : undefined,
    city: raw.city != null ? String(raw.city).trim() : undefined,
    programApplied: String(raw.programApplied || raw.coursePreferred || raw.program || 'General Admission').trim(),
    department: raw.department != null ? String(raw.department).trim() : undefined,
    appliedDate,
    submittedAt: typeof raw.submittedAt === 'string' ? raw.submittedAt : undefined,
    stage,
    entranceScore: typeof raw.entranceScore === 'number' && !Number.isNaN(raw.entranceScore) ? raw.entranceScore : 0,
    documentsVerified: Boolean(raw.documentsVerified),
    assignedCounselor: String(raw.assignedCounselor || 'Admissions Office').trim(),
    source,
  };
}

export function normalizeAdmissionList(items: unknown[]): AdmissionCandidate[] {
  const result: AdmissionCandidate[] = [];
  for (const item of items) {
    const normalized = normalizeAdmissionCandidate(item);
    if (normalized) result.push(normalized);
  }
  return result;
}

/**
 * Returns ONLY newly added / unapproved Google Form student entries so Admin sees
 * fresh registrations awaiting approval after clicking Fetch, excluding students
 * who have already been approved/emailed OR previously deleted by Admin.
 */
export function selectNewUnapprovedAdmissions(
  googleFormStudents: AdmissionCandidate[],
  newlyImportedIds?: ReadonlySet<string>,
  deletedTombstones?: DeletedAdmissionTombstone[]
): AdmissionCandidate[] {
  const deletedMatcher = buildDeletedAdmissionMatcher(deletedTombstones);

  const unapproved = googleFormStudents.filter((cand) => {
    if (isCandidateDeleted(cand, deletedMatcher)) return false;
    const alreadySent = cand.registrationEmailStatus === 'Sent';
    const alreadyEnrolledAndProvisioned =
      cand.stage === 'Enrolled' && Boolean(cand.studentAccountProvisioned);
    return !alreadySent && !alreadyEnrolledAndProvisioned;
  });

  return unapproved.sort((a, b) => {
    const aJustImported = newlyImportedIds?.has(a.id) ? 1 : 0;
    const bJustImported = newlyImportedIds?.has(b.id) ? 1 : 0;
    if (aJustImported !== bJustImported) return bJustImported - aJustImported;
    const ta = parseTimestampMs(a.submittedAt || a.appliedDate);
    const tb = parseTimestampMs(b.submittedAt || b.appliedDate);
    return tb - ta;
  });
}
