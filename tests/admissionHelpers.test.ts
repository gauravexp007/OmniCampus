import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDeletedAdmissionMatcher,
  buildDeletedAdmissionTombstoneId,
  isApprovingCandidateEmailValid,
  isCandidateDeleted,
  isSubmissionDeleted,
  normalizeAdmissionCandidate,
  normalizeAdmissionList,
  selectNewUnapprovedAdmissions,
  type DeletedAdmissionTombstone,
} from '../src/utils/admissionHelpers.ts';
import { AdmissionCandidate } from '../src/types.ts';

describe('Admission Desk Normalization & New-Student Fetch Helpers', () => {
  it('safely normalizes partial admission documents so missing string fields never crash toLowerCase()', () => {
    const partial = normalizeAdmissionCandidate(
      {
        email: 'new.student@example.edu',
        source: 'Google Form',
      },
      'gform-abc123'
    );

    assert.ok(partial);
    assert.equal(partial.id, 'gform-abc123');
    assert.equal(partial.candidateName.toLowerCase(), 'unnamed applicant');
    assert.equal(partial.applicationNo.toLowerCase(), 'adm-bc123');
    assert.equal(partial.programApplied.toLowerCase(), 'general admission');
    assert.equal(partial.email.toLowerCase(), 'new.student@example.edu');
    assert.equal(partial.stage, 'Applied');
  });

  it('drops empty/corrupt stub documents during list normalization', () => {
    const cleaned = normalizeAdmissionList([
      { id: 'orphan-1', registrationEmailStatus: 'Failed' },
      { id: 'valid-1', candidateName: 'Aarav Sharma', email: 'aarav@uni.edu' },
      null,
    ]);

    assert.equal(cleaned.length, 1);
    assert.equal(cleaned[0].id, 'valid-1');
    assert.equal(cleaned[0].candidateName, 'Aarav Sharma');
  });

  it('returns ONLY newly added / unapproved students on Fetch, excluding already-approved entries', () => {
    const students: AdmissionCandidate[] = [
      {
        id: 'gform-old-approved',
        applicationNo: 'GF-2026-0001',
        candidateName: 'Already Approved Student',
        email: 'approved@uni.edu',
        phone: '9999999999',
        programApplied: 'B.Tech AI',
        appliedDate: '2026-12-01',
        submittedAt: '2026-12-01T10:00:00.000Z',
        stage: 'Enrolled',
        entranceScore: 0,
        documentsVerified: true,
        assignedCounselor: 'Google Form Intake',
        source: 'Google Form',
        studentAccountProvisioned: true,
        registrationEmailStatus: 'Sent',
      },
      {
        id: 'gform-pending-1',
        applicationNo: 'GF-2026-0002',
        candidateName: 'Pending Student',
        email: 'pending@uni.edu',
        phone: '8888888888',
        programApplied: 'B.Tech CSE',
        appliedDate: '2026-12-06',
        submittedAt: '2026-12-06T12:00:00.000Z',
        stage: 'Applied',
        entranceScore: 0,
        documentsVerified: false,
        assignedCounselor: 'Google Form Intake',
        source: 'Google Form',
        studentAccountProvisioned: false,
        registrationEmailStatus: 'Pending',
      },
      {
        id: 'gform-just-submitted',
        applicationNo: 'GF-2026-0003',
        candidateName: 'Brand New Student',
        email: 'brandnew@uni.edu',
        phone: '7777777777',
        programApplied: 'MBA',
        appliedDate: '2026-12-07',
        submittedAt: '2026-12-07T09:00:00.000Z',
        stage: 'Applied',
        entranceScore: 0,
        documentsVerified: false,
        assignedCounselor: 'Google Form Intake',
        source: 'Google Form',
        studentAccountProvisioned: false,
        registrationEmailStatus: 'Pending',
      },
    ];

    const result = selectNewUnapprovedAdmissions(students, new Set(['gform-just-submitted']));
    assert.deepEqual(
      result.map((s) => s.id),
      ['gform-just-submitted', 'gform-pending-1']
    );
  });

  it('validates candidate emails safely without crashing on undefined values', () => {
    assert.equal(isApprovingCandidateEmailValid(undefined), false);
    assert.equal(isApprovingCandidateEmailValid('not-provided@email.com'), false);
    assert.equal(isApprovingCandidateEmailValid('student@campus.edu'), true);
  });

  it('blocks previously deleted Google Form submissions by responseId, admissionId, and email on Fetch', () => {
    const tombstones: DeletedAdmissionTombstone[] = [
      {
        id: buildDeletedAdmissionTombstoneId({
          admissionId: 'gform-resp_001',
          googleFormResponseId: 'resp_001',
          email: 'deleted.by.resp@uni.edu',
        }),
        admissionId: 'gform-resp_001',
        googleFormResponseId: 'resp_001',
        email: 'deleted.by.resp@uni.edu',
        candidateName: 'Deleted Student One',
        deletedAt: '2026-12-08T10:00:00.000Z',
      },
      {
        id: buildDeletedAdmissionTombstoneId({
          admissionId: 'gform-resp_002',
        }),
        admissionId: 'gform-resp_002',
        deletedAt: '2026-12-08T10:05:00.000Z',
      },
      {
        id: buildDeletedAdmissionTombstoneId({
          email: 'deleted.email.only@uni.edu',
        }),
        email: 'deleted.email.only@uni.edu',
        deletedAt: '2026-12-08T10:10:00.000Z',
      },
    ];

    const matcher = buildDeletedAdmissionMatcher(tombstones);

    // Matched by explicit responseId
    assert.equal(isSubmissionDeleted({ responseId: 'resp_001', email: 'other@uni.edu' }, matcher), true);
    // Matched by responseId inferred from gform-* admissionId
    assert.equal(isSubmissionDeleted({ responseId: 'resp_002', email: 'fresh@uni.edu' }, matcher), true);
    // Matched by case-insensitive email even if resubmitted with a new responseId
    assert.equal(
      isSubmissionDeleted({ responseId: 'resp_999', email: 'DELETED.EMAIL.ONLY@UNI.EDU' }, matcher),
      true
    );
    // Brand new student is NOT blocked
    assert.equal(
      isSubmissionDeleted({ responseId: 'resp_new_003', email: 'new.applicant@uni.edu' }, matcher),
      false
    );
    // Candidate matcher also catches direct admission records
    assert.equal(
      isCandidateDeleted({ id: 'gform-resp_002', email: 'anything@uni.edu' }, matcher),
      true
    );
  });

  it('excludes previously deleted students in selectNewUnapprovedAdmissions so only genuinely new students show', () => {
    const tombstones: DeletedAdmissionTombstone[] = [
      {
        id: 'del-resp-deleted_1',
        admissionId: 'gform-deleted_1',
        googleFormResponseId: 'deleted_1',
        email: 'removed@uni.edu',
        deletedAt: '2026-12-08T10:00:00.000Z',
      },
    ];

    const candidates: AdmissionCandidate[] = [
      {
        id: 'gform-deleted_1',
        googleFormResponseId: 'deleted_1',
        applicationNo: 'GF-2026-0010',
        candidateName: 'Previously Deleted Student',
        email: 'removed@uni.edu',
        phone: '9999999999',
        programApplied: 'B.Tech CSE',
        appliedDate: '2026-12-08',
        submittedAt: '2026-12-08T09:00:00.000Z',
        stage: 'Applied',
        entranceScore: 0,
        documentsVerified: false,
        assignedCounselor: 'Google Form Intake',
        source: 'Google Form',
        studentAccountProvisioned: false,
        registrationEmailStatus: 'Pending',
      },
      {
        id: 'gform-resubmitted_same_email',
        googleFormResponseId: 'resp_re_1',
        applicationNo: 'GF-2026-0011',
        candidateName: 'Deleted Email Re-entry',
        email: 'removed@uni.edu',
        phone: '9999999999',
        programApplied: 'B.Tech CSE',
        appliedDate: '2026-12-08',
        submittedAt: '2026-12-08T09:30:00.000Z',
        stage: 'Applied',
        entranceScore: 0,
        documentsVerified: false,
        assignedCounselor: 'Google Form Intake',
        source: 'Google Form',
        studentAccountProvisioned: false,
        registrationEmailStatus: 'Pending',
      },
      {
        id: 'gform-brand_new_1',
        googleFormResponseId: 'brand_new_1',
        applicationNo: 'GF-2026-0012',
        candidateName: 'Genuinely New Student',
        email: 'new.student@uni.edu',
        phone: '8888888888',
        programApplied: 'B.Tech AI',
        appliedDate: '2026-12-08',
        submittedAt: '2026-12-08T10:15:00.000Z',
        stage: 'Applied',
        entranceScore: 0,
        documentsVerified: false,
        assignedCounselor: 'Google Form Intake',
        source: 'Google Form',
        studentAccountProvisioned: false,
        registrationEmailStatus: 'Pending',
      },
    ];

    const visible = selectNewUnapprovedAdmissions(
      candidates,
      new Set(['gform-brand_new_1']),
      tombstones
    );

    assert.deepEqual(
      visible.map((c) => c.id),
      ['gform-brand_new_1']
    );
  });
});
