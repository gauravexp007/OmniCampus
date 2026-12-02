import React, { useEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import {
  ShieldCheck,
  Clock,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Lock,
  UserCheck,
  BookOpen,
  MapPin,
  ArrowLeft,
  Loader2,
  QrCode,
  LogOut,
  Calendar,
} from 'lucide-react';
import { useERP } from '../../../context/ERPContext';
import { QRAttendanceRecord } from '../../../types';
import {
  fetchQRSessionStatusAPI,
  formatCountdown,
  QRApiError,
  QRSessionStatusResponse,
  syncServerTimeOffset,
  verifyStudentQRAttendanceAPI,
} from '../../../services/qrAttendanceService';

interface QRStudentVerificationPageProps {
  sessionId: string;
  token: string;
  onExitToDashboard: () => void;
}

export const QRStudentVerificationPage: React.FC<QRStudentVerificationPageProps> = ({
  sessionId,
  token,
  onExitToDashboard,
}) => {
  const {
    role,
    currentUser,
    firebaseUser,
    students,
    qrAttendanceSessions,
    qrAttendanceRecords,
    commitImmutableQRAttendanceRecord,
    appendQRAuditLog,
    logout,
  } = useERP();

  const [sessionStatus, setSessionStatus] = useState<QRSessionStatusResponse | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [serverOffsetMs, setServerOffsetMs] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const [submitting, setSubmitting] = useState(false);
  const [submittedRecord, setSubmittedRecord] = useState<QRAttendanceRecord | null>(null);
  const [verifyError, setVerifyError] = useState<{ code?: string; message: string } | null>(null);

  // Resolve authenticated student's ERP directory profile
  const matchedStudentProfile = useMemo(() => {
    const emailLower = (currentUser.email || firebaseUser?.email || '').trim().toLowerCase();
    const idNum = (currentUser.idNumber || '').trim().toLowerCase();
    const uid = (firebaseUser?.uid || currentUser.uid || '').trim();
    return (
      students.find(
        (s) =>
          (uid && s.id === uid) ||
          (emailLower && s.email?.trim().toLowerCase() === emailLower) ||
          (idNum && s.enrollmentNo?.trim().toLowerCase() === idNum)
      ) || null
    );
  }, [students, currentUser, firebaseUser]);

  const resolvedStudentId = matchedStudentProfile?.id || firebaseUser?.uid || currentUser.uid || '';
  const resolvedEnrollmentNo =
    matchedStudentProfile?.enrollmentNo || currentUser.idNumber || currentUser.email || 'UNASSIGNED';
  const resolvedStudentName = matchedStudentProfile?.name || currentUser.name || 'Student';
  const resolvedDepartment =
    matchedStudentProfile?.department || currentUser.department || 'General';

  // Firestore fallback session metadata (if session already closed or server restarted)
  const firestoreSession = useMemo(
    () => qrAttendanceSessions.find((s) => s.id === sessionId) || null,
    [qrAttendanceSessions, sessionId]
  );

  // Check if student already has a permanent record for this session in Firestore
  const existingPermanentRecord = useMemo(() => {
    const emailLower = (currentUser.email || firebaseUser?.email || '').trim().toLowerCase();
    return (
      qrAttendanceRecords.find(
        (r) =>
          r.sessionId === sessionId &&
          (r.studentId === resolvedStudentId ||
            (firebaseUser?.uid && r.studentUid === firebaseUser.uid) ||
            (emailLower && r.studentEmail?.toLowerCase() === emailLower) ||
            (resolvedEnrollmentNo &&
              r.enrollmentNo?.toLowerCase() === resolvedEnrollmentNo.toLowerCase()))
      ) || null
    );
  }, [qrAttendanceRecords, sessionId, resolvedStudentId, firebaseUser, currentUser.email, resolvedEnrollmentNo]);

  // Initial server clock sync + session lookup
  useEffect(() => {
    let active = true;
    const loadSession = async () => {
      setLoadingStatus(true);
      setStatusError(null);
      try {
        const [{ serverOffsetMs: offset }, statusData] = await Promise.all([
          syncServerTimeOffset(),
          fetchQRSessionStatusAPI(sessionId),
        ]);
        if (!active) return;
        setServerOffsetMs(offset);
        setSessionStatus(statusData);
      } catch (err) {
        if (!active) return;
        const apiErr = err as QRApiError;
        setStatusError(apiErr?.message || 'Unable to verify this QR attendance session.');
      } finally {
        if (active) setLoadingStatus(false);
      }
    };
    void loadSession();
    return () => {
      active = false;
    };
  }, [sessionId]);

  // Smooth 1-second server-synchronized clock tick
  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now() + serverOffsetMs);
    }, 500);
    return () => window.clearInterval(timer);
  }, [serverOffsetMs]);

  const activeMeta = sessionStatus?.session || firestoreSession;
  const submissionDeadlineMs = activeMeta?.submissionDeadlineMs || 0;
  const submissionRemainingSec = submissionDeadlineMs
    ? Math.max(0, Math.ceil((submissionDeadlineMs - nowMs) / 1000))
    : sessionStatus?.submissionRemainingSec ?? 0;

  const submissionProgressPct = Math.min(100, Math.max(0, (submissionRemainingSec / 600) * 100));
  const isDeadlineExpired =
    !loadingStatus &&
    (submissionRemainingSec <= 0 ||
      sessionStatus?.status === 'submission_closed' ||
      sessionStatus?.status === 'closed' ||
      firestoreSession?.status === 'closed');

  const finalRecord = submittedRecord || existingPermanentRecord;

  const handleConfirmAttendance = async () => {
    if (submitting || role !== 'Student') return;
    setSubmitting(true);
    setVerifyError(null);

    try {
      const response = await verifyStudentQRAttendanceAPI({
        sessionId,
        token,
        studentId: resolvedStudentId,
        enrollmentNo: resolvedEnrollmentNo,
        studentName: resolvedStudentName,
        department: resolvedDepartment,
        role,
      });

      const permanentRecord: QRAttendanceRecord = {
        id: response.recordId,
        sessionId: response.sessionId,
        timetableSlotId: response.timetableSlotId,
        studentId: response.student.studentId,
        studentUid: response.studentUid,
        enrollmentNo: response.student.enrollmentNo,
        studentName: response.student.studentName,
        studentEmail: response.student.email || currentUser.email,
        facultyId: response.facultyId,
        facultyUid: response.facultyUid,
        facultyName: response.facultyName,
        department: response.department,
        courseCode: response.courseCode,
        courseTitle: response.courseTitle,
        lectureLabel: response.lectureLabel,
        program: response.program,
        semester: response.semester,
        batch: response.batch,
        room: response.room,
        date: response.date,
        timeSlot: response.timeSlot,
        status: 'Present',
        markedMethod: 'QR_SCAN',
        serverTimestampMs: response.serverTimestampMs,
        markedAtIso: response.markedAtIso,
        tokenWindowIndex: response.tokenWindowIndex,
        verificationSignature: response.verificationSignature,
        immutable: true,
      };

      await commitImmutableQRAttendanceRecord(permanentRecord);
      await appendQRAuditLog({
        sessionId: response.sessionId,
        action: 'STUDENT_MARKED_PRESENT',
        targetStudentId: permanentRecord.studentId,
        targetEnrollmentNo: permanentRecord.enrollmentNo,
        courseCode: permanentRecord.courseCode,
        courseTitle: permanentRecord.courseTitle,
        department: permanentRecord.department,
        date: permanentRecord.date,
        details: `${permanentRecord.studentName} (${permanentRecord.enrollmentNo}) verified dynamic QR token #${response.tokenWindowIndex} and marked PRESENT.`,
        serverTimestampMs: response.serverTimestampMs,
      });

      setSubmittedRecord(permanentRecord);
    } catch (err) {
      const apiErr = err as QRApiError;
      const code = apiErr?.code || 'VERIFICATION_FAILED';
      const message = apiErr?.message || 'Attendance verification failed.';
      setVerifyError({ code, message });

      // Record security audit event for transparency
      const auditAction =
        code === 'DUPLICATE_SCAN'
          ? 'DUPLICATE_SCAN_BLOCKED'
          : code === 'DEADLINE_EXPIRED'
          ? 'DEADLINE_EXPIRED_BLOCKED'
          : code === 'TOKEN_EXPIRED' ||
            code === 'INVALID_TOKEN' ||
            code === 'TOKEN_REPLAY_OR_FORGED' ||
            code === 'INVALID_SIGNATURE'
          ? 'INVALID_OR_EXPIRED_TOKEN_BLOCKED'
          : 'UNAUTHORIZED_ATTEMPT_BLOCKED';

      await appendQRAuditLog({
        sessionId,
        action: auditAction,
        targetStudentId: resolvedStudentId,
        targetEnrollmentNo: resolvedEnrollmentNo,
        courseCode: activeMeta?.courseCode || 'UNKNOWN',
        courseTitle: activeMeta?.courseTitle || 'QR Attendance Verification',
        department: activeMeta?.department || resolvedDepartment,
        date: activeMeta?.date || new Date().toISOString().split('T')[0],
        details: `Blocked (${code}): ${message}`,
        serverTimestampMs: apiErr?.serverNowMs || Date.now(),
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen w-full bg-slate-50 dark:bg-[#111419] text-slate-900 dark:text-slate-100 flex flex-col items-center justify-center p-4 sm:p-6">
      <motion.div
        initial={{ opacity: 0, y: 14 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.25 }}
        className="w-full max-w-lg rounded-2xl bg-white dark:bg-[#191d24] border border-slate-200/80 dark:border-slate-800 shadow-xl overflow-hidden"
      >
        {/* Top Bar */}
        <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3 bg-slate-50/70 dark:bg-[#1e232c]/60">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-teal-50 dark:bg-teal-950/50 border border-teal-200/70 dark:border-teal-800/60 flex items-center justify-center text-teal-700 dark:text-teal-300 shrink-0">
              <QrCode className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-semibold uppercase tracking-wider text-teal-700 dark:text-teal-300">
                Smart QR Attendance
              </p>
              <h1 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white truncate">
                Lecture Verification Portal
              </h1>
            </div>
          </div>

          <button
            type="button"
            onClick={onExitToDashboard}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            ERP Home
          </button>
        </div>

        <div className="p-5 sm:p-6 space-y-5">
          {/* Role Guard: Only Students can mark student attendance */}
          {role !== 'Student' ? (
            <div className="rounded-xl p-5 bg-amber-50/90 dark:bg-amber-950/30 border border-amber-200/80 dark:border-amber-800/60 space-y-3">
              <div className="flex items-start gap-3">
                <AlertTriangle className="w-5 h-5 text-amber-700 dark:text-amber-300 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <h2 className="text-sm font-bold text-amber-950 dark:text-amber-100">
                    Student ERP Account Required
                  </h2>
                  <p className="text-xs leading-relaxed text-amber-900/90 dark:text-amber-200/90">
                    You are currently signed in as <span className="font-semibold">{currentUser.name}</span> ({role}).
                    Student QR attendance verification is restricted exclusively to authenticated Student accounts.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  onClick={onExitToDashboard}
                  className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold hover:opacity-90 transition-opacity cursor-pointer"
                >
                  Open {role} Dashboard
                </button>
                <button
                  type="button"
                  onClick={() => void logout()}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl border border-amber-300 dark:border-amber-700 text-amber-950 dark:text-amber-100 text-xs font-semibold hover:bg-amber-100/70 dark:hover:bg-amber-900/40 transition-colors cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  Switch Account
                </button>
              </div>
            </div>
          ) : loadingStatus ? (
            <div className="py-12 flex flex-col items-center justify-center gap-3 text-center">
              <Loader2 className="w-8 h-8 text-teal-600 animate-spin" />
              <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
                Synchronizing server clock & verifying lecture session…
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">Session {sessionId}</p>
            </div>
          ) : finalRecord ? (
            /* Permanent Immutable Confirmation Receipt */
            <div className="space-y-4">
              <div
                className={`rounded-2xl p-5 border text-center space-y-2.5 ${
                  finalRecord.status === 'Present'
                    ? 'bg-emerald-50/90 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/60'
                    : 'bg-rose-50/90 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800/60'
                }`}
              >
                <div
                  className={`mx-auto w-12 h-12 rounded-2xl flex items-center justify-center ${
                    finalRecord.status === 'Present'
                      ? 'bg-emerald-100 dark:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300'
                      : 'bg-rose-100 dark:bg-rose-900/60 text-rose-700 dark:text-rose-300'
                  }`}
                >
                  {finalRecord.status === 'Present' ? (
                    <CheckCircle2 className="w-7 h-7" />
                  ) : (
                    <XCircle className="w-7 h-7" />
                  )}
                </div>

                <div>
                  <h2
                    className={`text-lg font-bold ${
                      finalRecord.status === 'Present'
                        ? 'text-emerald-950 dark:text-emerald-100'
                        : 'text-rose-950 dark:text-rose-100'
                    }`}
                  >
                    {finalRecord.status === 'Present'
                      ? 'Attendance Marked: PRESENT'
                      : 'Attendance Recorded: ABSENT'}
                  </h2>
                  <p
                    className={`text-xs mt-1 ${
                      finalRecord.status === 'Present'
                        ? 'text-emerald-800 dark:text-emerald-200/90'
                        : 'text-rose-800 dark:text-rose-200/90'
                    }`}
                  >
                    {finalRecord.status === 'Present'
                      ? 'Your lecture attendance has been verified by the server and permanently sealed.'
                      : 'The 10-minute lecture attendance window closed before verification was completed.'}
                  </p>
                </div>
              </div>

              {/* Immutable Receipt Breakdown */}
              <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/40 p-4 space-y-2.5 text-xs">
                <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-200/70 dark:border-slate-800">
                  <span className="font-semibold text-slate-500 dark:text-slate-400">Subject</span>
                  <span className="font-bold text-slate-900 dark:text-white text-right">
                    {finalRecord.courseCode} · {finalRecord.courseTitle}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500 dark:text-slate-400">Student</span>
                  <span className="font-semibold text-slate-800 dark:text-slate-100">
                    {finalRecord.studentName} ({finalRecord.enrollmentNo})
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500 dark:text-slate-400">Faculty</span>
                  <span className="font-semibold text-slate-800 dark:text-slate-100">
                    {finalRecord.facultyName}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500 dark:text-slate-400">Lecture Time</span>
                  <span className="font-semibold text-slate-800 dark:text-slate-100 tabular-nums">
                    {finalRecord.date} · {finalRecord.timeSlot}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500 dark:text-slate-400">Server Timestamp</span>
                  <span className="font-semibold text-slate-800 dark:text-slate-100 tabular-nums">
                    {new Date(finalRecord.serverTimestampMs).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                      second: '2-digit',
                    })}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-200/70 dark:border-slate-800">
                  <span className="inline-flex items-center gap-1 text-slate-500 dark:text-slate-400">
                    <Lock className="w-3.5 h-3.5 text-teal-600" />
                    Record Lock
                  </span>
                  <span className="font-mono text-[11px] font-semibold text-teal-700 dark:text-teal-300">
                    IMMUTABLE · #{finalRecord.verificationSignature.slice(0, 12).toUpperCase()}
                  </span>
                </div>
              </div>

              <button
                type="button"
                onClick={onExitToDashboard}
                className="w-full py-3 px-4 rounded-xl bg-teal-600 hover:bg-teal-700 text-white font-semibold text-sm shadow-sm transition-colors cursor-pointer"
              >
                View My Attendance Analytics
              </button>
            </div>
          ) : (
            /* Active Verification Form */
            <div className="space-y-5">
              {/* Lecture Metadata Card */}
              {activeMeta ? (
                <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 p-4 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-teal-700 dark:text-teal-300">
                        {activeMeta.courseCode} · {activeMeta.department}
                      </p>
                      <h2 className="text-base font-bold text-slate-900 dark:text-white mt-0.5">
                        {activeMeta.courseTitle}
                      </h2>
                    </div>
                    <span
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold shrink-0 ${
                        isDeadlineExpired
                          ? 'bg-rose-100 dark:bg-rose-950/60 text-rose-800 dark:text-rose-200'
                          : 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-200'
                      }`}
                    >
                      {isDeadlineExpired ? 'Window Closed' : 'Accepting Scans'}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5 pt-2 border-t border-slate-200/70 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-300">
                    <div className="flex items-center gap-1.5">
                      <BookOpen className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span className="truncate">{activeMeta.facultyName}</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span className="truncate">
                        Room {activeMeta.room} · {activeMeta.batch}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Calendar className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span className="tabular-nums">{activeMeta.date}</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span className="tabular-nums truncate">{activeMeta.scheduledTimeRange}</span>
                    </div>
                  </div>
                </div>
              ) : null}

              {/* Submission Countdown Timer */}
              {activeMeta && !statusError && (
                <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 p-4 space-y-2.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5 text-teal-600" />
                      10-Minute Attendance Window
                    </span>
                    <span
                      className={`font-bold text-sm tabular-nums ${
                        submissionRemainingSec <= 60
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-teal-700 dark:text-teal-300'
                      }`}
                    >
                      {isDeadlineExpired ? '00:00' : formatCountdown(submissionRemainingSec)}
                    </span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-500 ${
                        submissionRemainingSec <= 60 ? 'bg-rose-500' : 'bg-teal-500'
                      }`}
                      style={{ width: `${isDeadlineExpired ? 0 : submissionProgressPct}%` }}
                    />
                  </div>
                </div>
              )}

              {/* Verified Authenticated Student Identity */}
              <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 p-4 flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-sky-50 dark:bg-sky-950/50 border border-sky-200/70 dark:border-sky-800/50 flex items-center justify-center text-sky-700 dark:text-sky-300 shrink-0">
                  <UserCheck className="w-5 h-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    Authenticated Student Account
                  </p>
                  <p className="text-sm font-bold text-slate-900 dark:text-white truncate">
                    {resolvedStudentName}
                  </p>
                  <p className="text-xs text-slate-600 dark:text-slate-300 truncate">
                    {resolvedEnrollmentNo} · {currentUser.email}
                  </p>
                </div>
              </div>

              {/* Error Banner (Expired Session, Expired 5s Token, Duplicate, Not Enrolled) */}
              {(statusError || verifyError) && (
                <div className="rounded-xl p-4 bg-rose-50/90 dark:bg-rose-950/35 border border-rose-200 dark:border-rose-800/70 flex items-start gap-3">
                  <XCircle className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                  <div className="space-y-1 text-xs">
                    <p className="font-bold text-rose-950 dark:text-rose-100">
                      {verifyError?.code === 'TOKEN_EXPIRED'
                        ? 'QR Code Expired (5-Second Rotation)'
                        : verifyError?.code === 'DUPLICATE_SCAN'
                        ? 'Duplicate Submission Blocked'
                        : verifyError?.code === 'DEADLINE_EXPIRED'
                        ? '10-Minute Attendance Window Closed'
                        : verifyError?.code === 'NOT_ENROLLED'
                        ? 'Enrollment Mismatch'
                        : 'Verification Blocked'}
                    </p>
                    <p className="text-rose-800 dark:text-rose-200/90 leading-relaxed">
                      {verifyError?.message || statusError}
                    </p>
                  </div>
                </div>
              )}

              {/* Primary Submission Action */}
              <div className="space-y-2.5">
                <button
                  type="button"
                  disabled={submitting || Boolean(statusError) || isDeadlineExpired || !token}
                  onClick={() => void handleConfirmAttendance()}
                  className="w-full py-3.5 px-4 rounded-xl bg-teal-600 hover:bg-teal-700 disabled:bg-slate-300 dark:disabled:bg-slate-800 disabled:text-slate-500 text-white font-bold text-sm shadow-sm transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:cursor-not-allowed"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Verifying Dynamic Token…
                    </>
                  ) : isDeadlineExpired ? (
                    <>
                      <Lock className="w-4 h-4" />
                      Submission Window Closed
                    </>
                  ) : (
                    <>
                      <ShieldCheck className="w-4 h-4" />
                      Verify &amp; Mark Attendance PRESENT
                    </>
                  )}
                </button>

                <p className="text-[11px] text-center text-slate-500 dark:text-slate-400 flex items-center justify-center gap-1.5">
                  <Lock className="w-3 h-3" />
                  Server-verified rotating token · Permanent &amp; non-editable once submitted
                </p>
              </div>
            </div>
          )}
        </div>
      </motion.div>
    </div>
  );
};
