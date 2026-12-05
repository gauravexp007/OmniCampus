import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { motion, AnimatePresence } from 'motion/react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from 'recharts';
import {
  QrCode,
  Clock,
  ShieldCheck,
  RefreshCw,
  CheckCircle2,
  XCircle,
  Users,
  Download,
  Lock,
  Play,
  Square,
  Copy,
  Check,
  AlertCircle,
  Calendar,
  BookOpen,
  Search,
  History,
  FileSpreadsheet,
  ExternalLink,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { useERP } from '../../../context/ERPContext';
import {
  QRAttendanceRecord,
  QRAttendanceSession,
  TimetableSlot,
} from '../../../types';
import {
  buildStudentQRScanUrl,
  closeOrFinalizeQRSessionAPI,
  createQRSessionAPI,
  evaluateLectureQREligibility,
  exportQRAttendanceCSV,
  fetchRotatingQRTokenAPI,
  formatCountdown,
  matchEligibleStudentsForSlot,
  QR_ROTATION_SECONDS,
  QRApiError,
  syncServerTimeOffset,
} from '../../../services/qrAttendanceService';

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export const FacultyQRAttendancePanel: React.FC = () => {
  const {
    role,
    currentUser,
    firebaseUser,
    timetableSlots,
    students,
    faculty,
    qrAttendanceSessions,
    qrAttendanceRecords,
    qrAttendanceAuditLogs,
    saveQRAttendanceSession,
    commitImmutableQRAttendanceRecord,
    finalizeQRAttendanceAbsents,
    appendQRAuditLog,
  } = useERP();

  const [serverOffsetMs, setServerOffsetMs] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [showAllLectures, setShowAllLectures] = useState(false);

  // Active live QR session state
  const [activeSession, setActiveSession] = useState<QRAttendanceSession | null>(null);
  const [currentToken, setCurrentToken] = useState<string>('');
  const [tokenWindowIndex, setTokenWindowIndex] = useState<number>(0);
  const [tokenExpiresAtMs, setTokenExpiresAtMs] = useState<number>(0);
  const [startingSlotId, setStartingSlotId] = useState<string | null>(null);
  const [showDemoPicker, setShowDemoPicker] = useState(false);
  const [selectedDemoSlotId, setSelectedDemoSlotId] = useState<string>('INSTANT_DEMO');
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [finalizing, setFinalizing] = useState(false);

  // Records sub-tabs & filters
  const [recordsView, setRecordsView] = useState<'lectures' | 'subjects' | 'students' | 'audit'>('lectures');
  const [expandedSessionId, setExpandedSessionId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [subjectFilter, setSubjectFilter] = useState('ALL');

  const autoCloseTriggeredRef = useRef<string | null>(null);
  const autoOpenedSlotsRef = useRef<Set<string>>(new Set());
  const syncedServerRecordIdsRef = useRef<Set<string>>(new Set());
  const qrRecordsRef = useRef<QRAttendanceRecord[]>(qrAttendanceRecords);
  qrRecordsRef.current = qrAttendanceRecords;

  // Persist any newly server-verified student scans (including no-login guest scans) into Firestore
  const syncServerVerifiedRecords = useCallback(
    async (records?: QRAttendanceRecord[]) => {
      if (!Array.isArray(records) || records.length === 0) return;
      for (const rec of records) {
        if (!rec?.id) continue;
        const alreadyInLocal = qrRecordsRef.current.some((existing) => existing.id === rec.id);
        if (alreadyInLocal || syncedServerRecordIdsRef.current.has(rec.id)) {
          syncedServerRecordIdsRef.current.add(rec.id);
          continue;
        }
        syncedServerRecordIdsRef.current.add(rec.id);
        try {
          await commitImmutableQRAttendanceRecord(rec);
          await appendQRAuditLog({
            sessionId: rec.sessionId,
            action: 'STUDENT_MARKED_PRESENT',
            targetStudentId: rec.studentId,
            targetEnrollmentNo: rec.enrollmentNo,
            courseCode: rec.courseCode,
            courseTitle: rec.courseTitle,
            department: rec.department,
            date: rec.date,
            details: `${rec.studentName} (${rec.enrollmentNo}) verified dynamic QR token and marked PRESENT.`,
            serverTimestampMs: rec.serverTimestampMs,
          });
        } catch {
          // Allow retry on next poll if transient Firestore error occurred
          syncedServerRecordIdsRef.current.delete(rec.id);
        }
      }
    },
    [commitImmutableQRAttendanceRecord, appendQRAuditLog]
  );

  // Synchronize authoritative server clock on mount & every 60 seconds
  useEffect(() => {
    let mounted = true;
    const syncClock = async () => {
      try {
        const { serverOffsetMs: offset } = await syncServerTimeOffset();
        if (mounted) {
          setServerOffsetMs(offset);
          setNowMs(Date.now() + offset);
        }
      } catch {
        // Keep local clock offset if transient error
      }
    };
    void syncClock();
    const resyncTimer = window.setInterval(() => void syncClock(), 60_000);
    return () => {
      mounted = false;
      window.clearInterval(resyncTimer);
    };
  }, []);

  // Tick live UI clock every 250ms for smooth 5-second QR rotation progress ring & countdowns
  useEffect(() => {
    const tick = window.setInterval(() => {
      setNowMs(Date.now() + serverOffsetMs);
    }, 250);
    return () => window.clearInterval(tick);
  }, [serverOffsetMs]);

  // Resolve current faculty's directory record
  const currentFacultyMember = useMemo(() => {
    const myEmail = (currentUser.email || firebaseUser?.email || '').trim().toLowerCase();
    const myId = (currentUser.idNumber || '').trim().toLowerCase();
    const myName = (currentUser.name || '').trim().toLowerCase();
    return (
      faculty.find(
        (f) =>
          (firebaseUser?.uid && f.id === firebaseUser.uid) ||
          (myEmail && f.email?.trim().toLowerCase() === myEmail) ||
          (myId && f.employeeId?.trim().toLowerCase() === myId) ||
          (myName && f.name?.trim().toLowerCase() === myName)
      ) || null
    );
  }, [faculty, currentUser, firebaseUser]);

  const resolvedFacultyId =
    currentFacultyMember?.employeeId || currentUser.idNumber || firebaseUser?.uid || 'FAC-001';
  const resolvedFacultyName = currentFacultyMember?.name || currentUser.name || 'Faculty Member';
  const resolvedFacultyEmail = (
    currentFacultyMember?.email ||
    currentUser.email ||
    firebaseUser?.email ||
    ''
  )
    .trim()
    .toLowerCase();

  // Automatically identify faculty's assigned lectures from ERP timetable
  const assignedLectures = useMemo(() => {
    if (showAllLectures && role === 'Director') {
      return timetableSlots;
    }
    const nameLower = resolvedFacultyName.trim().toLowerCase();
    const idLower = resolvedFacultyId.trim().toLowerCase();
    const uidLower = (firebaseUser?.uid || '').trim().toLowerCase();

    const matched = timetableSlots.filter((slot) => {
      const slotEmail = (slot.facultyEmail || '').trim().toLowerCase();
      const slotFacId = (slot.facultyId || '').trim().toLowerCase();
      const slotInst = (slot.instructor || '').trim().toLowerCase();
      return (
        (resolvedFacultyEmail && slotEmail && slotEmail === resolvedFacultyEmail) ||
        (idLower && slotFacId && slotFacId === idLower) ||
        (uidLower && slotFacId && slotFacId === uidLower) ||
        (nameLower && slotInst && (slotInst === nameLower || slotInst.includes(nameLower) || nameLower.includes(slotInst)))
      );
    });
    return matched;
  }, [timetableSlots, resolvedFacultyEmail, resolvedFacultyId, resolvedFacultyName, firebaseUser?.uid, showAllLectures, role]);

  const todayWeekday = WEEKDAYS[new Date(nowMs).getDay()];

  const todayAssignedLectures = useMemo(
    () =>
      assignedLectures
        .filter((slot) => slot.day.trim().toLowerCase() === todayWeekday.toLowerCase())
        .map((slot) => ({
          slot,
          eligibility: evaluateLectureQREligibility(slot, nowMs),
          eligibleStudents: matchEligibleStudentsForSlot(slot, students),
        }))
        .sort((a, b) => a.eligibility.scheduledStartMs - b.eligibility.scheduledStartMs),
    [assignedLectures, todayWeekday, nowMs, students]
  );

  const upcomingOtherDayLectures = useMemo(
    () => assignedLectures.filter((slot) => slot.day.trim().toLowerCase() !== todayWeekday.toLowerCase()),
    [assignedLectures, todayWeekday]
  );

  // Live records for the active session
  const activeSessionRecords = useMemo(() => {
    if (!activeSession) return [];
    return qrAttendanceRecords
      .filter((r) => r.sessionId === activeSession.id)
      .sort((a, b) => b.serverTimestampMs - a.serverTimestampMs);
  }, [qrAttendanceRecords, activeSession]);

  const activePresentCount = useMemo(
    () => activeSessionRecords.filter((r) => r.status === 'Present').length,
    [activeSessionRecords]
  );
  const activeAbsentCount = useMemo(
    () => activeSessionRecords.filter((r) => r.status === 'Absent').length,
    [activeSessionRecords]
  );
  const activePendingCount = activeSession
    ? Math.max(0, activeSession.eligibleCount - activePresentCount - activeAbsentCount)
    : 0;
  const activeTotalStudents = activeSession
    ? Math.max(activeSession.eligibleCount, activeSessionRecords.length)
    : 0;

  // Finalize auto-absents and/or close session cleanly
  const runFinalizeOrClose = useCallback(
    async (session: QRAttendanceSession, mode: 'finalize_absents' | 'close_session') => {
      if (finalizing) return;
      setFinalizing(true);
      try {
        const alreadyRecordedIds = qrRecordsRef.current
          .filter((r) => r.sessionId === session.id)
          .map((r) => r.studentId);

        const resp = await closeOrFinalizeQRSessionAPI({
          sessionId: session.id,
          mode,
          alreadyRecordedStudentIds: alreadyRecordedIds,
          fallbackEligibleStudents: session.eligibleStudents,
        });

        // Commit any final-second server-verified Present records before finalizing Absents
        if (resp.verifiedRecords && resp.verifiedRecords.length > 0) {
          await syncServerVerifiedRecords(resp.verifiedRecords);
        }

        const absentRecords: QRAttendanceRecord[] = resp.absentReceipts.map((receipt) => ({
          id: receipt.recordId,
          sessionId: session.id,
          timetableSlotId: session.timetableSlotId,
          studentId: receipt.student.studentId,
          enrollmentNo: receipt.student.enrollmentNo,
          studentName: receipt.student.studentName,
          studentEmail: receipt.student.email,
          facultyId: session.facultyId,
          facultyUid: session.facultyUid,
          facultyName: session.facultyName,
          department: session.department,
          courseCode: session.courseCode,
          courseTitle: session.courseTitle,
          lectureLabel: `${session.courseCode} • ${session.scheduledTimeRange}`,
          program: session.program,
          semester: session.semester,
          batch: session.batch,
          room: session.room,
          date: session.date,
          timeSlot: session.scheduledTimeRange,
          status: 'Absent',
          markedMethod: 'AUTO_ABSENT_TIMEOUT',
          serverTimestampMs: receipt.serverTimestampMs,
          markedAtIso: receipt.markedAtIso,
          verificationSignature: receipt.verificationSignature,
          immutable: true,
        }));

        const nextStatus: 'submission_closed' | 'closed' =
          mode === 'close_session' || resp.status === 'closed' ? 'closed' : 'submission_closed';

        await finalizeQRAttendanceAbsents({
          session,
          absentRecords,
          nextStatus,
          closedAtMs: resp.closedAtMs ?? (nextStatus === 'closed' ? resp.serverTimestampMs : undefined),
        });

        setActiveSession((prev) =>
          prev && prev.id === session.id
            ? {
                ...prev,
                status: nextStatus,
                autoAbsentsFinalized: true,
                closedAtMs: resp.closedAtMs ?? prev.closedAtMs,
              }
            : prev
        );
      } catch (err) {
        const apiErr = err as QRApiError;
        setSessionError(apiErr?.message || 'Unable to finalize remaining absent records.');
      } finally {
        setFinalizing(false);
      }
    },
    [finalizing, finalizeQRAttendanceAbsents, syncServerVerifiedRecords]
  );

  // Automatic 5-second dynamic token rotation + live sync of guest student QR scans while session is open
  useEffect(() => {
    if (!activeSession || activeSession.status === 'closed') return;
    let cancelled = false;

    const rotateToken = async () => {
      try {
        const res = await fetchRotatingQRTokenAPI(activeSession.id);
        if (cancelled) return;
        setCurrentToken(res.token);
        setTokenWindowIndex(res.windowIndex);
        setTokenExpiresAtMs(res.tokenExpiresAtMs);
        if (res.verifiedRecords && res.verifiedRecords.length > 0) {
          void syncServerVerifiedRecords(res.verifiedRecords);
        }
      } catch (err) {
        if (cancelled) return;
        const apiErr = err as QRApiError;
        if (apiErr.code === 'SESSION_EXPIRED' || apiErr.code === 'SESSION_NOT_FOUND') {
          setActiveSession((prev) => (prev ? { ...prev, status: 'closed' } : null));
        }
      }
    };

    const interval = window.setInterval(() => {
      void rotateToken();
    }, 2_000);

    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [activeSession?.id, activeSession?.status, syncServerVerifiedRecords]);

  // Watch 10-minute window expiration from lecture start to immediately close QR & mark remaining students ABSENT
  useEffect(() => {
    if (!activeSession || activeSession.status === 'closed') return;

    if (
      nowMs >= activeSession.expiresAtMs &&
      autoCloseTriggeredRef.current !== activeSession.id
    ) {
      autoCloseTriggeredRef.current = activeSession.id;
      void runFinalizeOrClose(activeSession, 'close_session');
    }
  }, [activeSession, nowMs, runFinalizeOrClose]);

  // Start / Resume Live Dynamic QR Session (supports demoMode for checking any timeslot, valid 10 min from click)
  const handleStartQRSession = useCallback(async (slot: TimetableSlot, demoMode = false) => {
    setStartingSlotId(demoMode ? `demo-${slot.id}` : slot.id);
    setSessionError(null);
    try {
      const eligibleStudents = matchEligibleStudentsForSlot(slot, students);
      const res = await createQRSessionAPI({
        slot,
        facultyId: resolvedFacultyId,
        facultyName: resolvedFacultyName,
        facultyEmail: resolvedFacultyEmail,
        department: slot.department || currentUser.department || 'General',
        eligibleStudents,
        demoMode,
      });

      await saveQRAttendanceSession(res.session);
      if (res.verifiedRecords && res.verifiedRecords.length > 0) {
        void syncServerVerifiedRecords(res.verifiedRecords);
      }
      if (!res.reused) {
        await appendQRAuditLog({
          sessionId: res.session.id,
          action: 'SESSION_CREATED',
          courseCode: res.session.courseCode,
          courseTitle: res.session.courseTitle,
          department: res.session.department,
          date: res.session.date,
          details: demoMode
            ? `Demo QR attendance opened for checking ${res.session.courseCode} (valid strictly 10 minutes from generation).`
            : `Dynamic 5-sec QR attendance opened at lecture start for ${res.session.courseCode} (${res.session.eligibleCount} eligible students, 10-minute window).`,
          serverTimestampMs: res.serverNowMs,
        });
      }

      autoCloseTriggeredRef.current = null;
      setActiveSession(res.session);
      setExpandedSessionId(res.session.id);
      setCurrentToken(res.token);
      setTokenWindowIndex(res.windowIndex);
      setTokenExpiresAtMs(res.tokenExpiresAtMs);
      if (demoMode) {
        setShowDemoPicker(false);
      }
    } catch (err) {
      const apiErr = err as QRApiError;
      setSessionError(apiErr?.message || 'Unable to generate QR code for this lecture.');
    } finally {
      setStartingSlotId(null);
    }
  }, [
    students,
    resolvedFacultyId,
    resolvedFacultyName,
    resolvedFacultyEmail,
    currentUser.department,
    saveQRAttendanceSession,
    appendQRAuditLog,
    syncServerVerifiedRecords,
  ]);

  const handleGenerateSelectedDemoQR = useCallback(() => {
    const pickedSlot =
      selectedDemoSlotId !== 'INSTANT_DEMO'
        ? assignedLectures.find((s) => s.id === selectedDemoSlotId) ||
          timetableSlots.find((s) => s.id === selectedDemoSlotId)
        : undefined;

    if (pickedSlot) {
      void handleStartQRSession(pickedSlot, true);
      return;
    }

    const nowDate = new Date(nowMs);
    const endDate = new Date(nowMs + 10 * 60 * 1000);
    const pad2 = (n: number) => String(n).padStart(2, '0');
    const start24 = `${pad2(nowDate.getHours())}:${pad2(nowDate.getMinutes())}`;
    const end24 = `${pad2(endDate.getHours())}:${pad2(endDate.getMinutes())}`;
    const fmt12 = (d: Date) =>
      d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', hour12: true });

    const rawWeekday = WEEKDAYS[nowDate.getDay()];
    const demoDay: TimetableSlot['day'] =
      rawWeekday === 'Monday' ||
      rawWeekday === 'Tuesday' ||
      rawWeekday === 'Wednesday' ||
      rawWeekday === 'Thursday' ||
      rawWeekday === 'Friday' ||
      rawWeekday === 'Saturday'
        ? rawWeekday
        : 'Monday';

    const demoSlot: TimetableSlot = {
      id: `demo-slot-${Date.now()}`,
      day: demoDay,
      time: `${fmt12(nowDate)} - ${fmt12(endDate)}`,
      startTime: start24,
      endTime: end24,
      courseCode: 'DEMO-QR',
      courseTitle: 'Demo Attendance Check',
      instructor: resolvedFacultyName,
      facultyId: resolvedFacultyId,
      facultyEmail: resolvedFacultyEmail,
      department: currentFacultyMember?.department || currentUser.department || 'General',
      room: 'Demo Room',
      batch: 'All Batches',
      type: 'Lecture',
    };
    void handleStartQRSession(demoSlot, true);
  }, [
    selectedDemoSlotId,
    assignedLectures,
    timetableSlots,
    nowMs,
    resolvedFacultyName,
    resolvedFacultyId,
    resolvedFacultyEmail,
    currentFacultyMember?.department,
    currentUser.department,
    handleStartQRSession,
  ]);

  // Automatically open QR code at the scheduled lecture start time for today's active 10-minute window
  useEffect(() => {
    if (activeSession && activeSession.status !== 'closed') return;
    if (startingSlotId) return;

    const nowDate = new Date(nowMs);
    const todayKey = `${nowDate.getFullYear()}-${String(nowDate.getMonth() + 1).padStart(2, '0')}-${String(
      nowDate.getDate()
    ).padStart(2, '0')}`;

    const liveLecture = todayAssignedLectures.find(({ slot, eligibility }) => {
      if (eligibility.state !== 'unlocked') return false;
      return !autoOpenedSlotsRef.current.has(`${slot.id}_${todayKey}`);
    });

    if (liveLecture) {
      autoOpenedSlotsRef.current.add(`${liveLecture.slot.id}_${todayKey}`);
      void handleStartQRSession(liveLecture.slot);
    }
  }, [todayAssignedLectures, activeSession, startingSlotId, nowMs, handleStartQRSession]);

  const assignedSlotIds = useMemo(
    () => new Set(assignedLectures.map((s) => s.id)),
    [assignedLectures]
  );

  // Faculty's historical sessions & records (matched by UID, email, ID, name, or assigned timetable slot)
  const facultySessions = useMemo(() => {
    const uid = firebaseUser?.uid || '';
    const nameLower = resolvedFacultyName.trim().toLowerCase();
    return qrAttendanceSessions
      .filter(
        (s) =>
          role === 'Director' ||
          (uid && s.facultyUid === uid) ||
          (resolvedFacultyEmail && s.facultyEmail?.toLowerCase() === resolvedFacultyEmail) ||
          s.facultyId === resolvedFacultyId ||
          (nameLower && s.facultyName?.trim().toLowerCase() === nameLower) ||
          assignedSlotIds.has(s.timetableSlotId)
      )
      .sort((a, b) => b.openedAtMs - a.openedAtMs);
  }, [
    qrAttendanceSessions,
    firebaseUser?.uid,
    resolvedFacultyEmail,
    resolvedFacultyId,
    resolvedFacultyName,
    assignedSlotIds,
    role,
  ]);

  const facultyRecords = useMemo(() => {
    const uid = firebaseUser?.uid || '';
    const nameLower = resolvedFacultyName.trim().toLowerCase();
    const sessionIdSet = new Set(facultySessions.map((s) => s.id));
    return qrAttendanceRecords
      .filter(
        (r) =>
          role === 'Director' ||
          sessionIdSet.has(r.sessionId) ||
          (uid && r.facultyUid === uid) ||
          r.facultyId === resolvedFacultyId ||
          (nameLower && r.facultyName?.trim().toLowerCase() === nameLower) ||
          assignedSlotIds.has(r.timetableSlotId)
      )
      .sort((a, b) => b.serverTimestampMs - a.serverTimestampMs);
  }, [
    qrAttendanceRecords,
    facultySessions,
    firebaseUser?.uid,
    resolvedFacultyId,
    resolvedFacultyName,
    assignedSlotIds,
    role,
  ]);

  // Consolidated lecture attendance sheets (one card per lecture with Date & Time once + total students + student names)
  const lectureAttendanceSheets = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const sheetMap = new Map<
      string,
      {
        sessionId: string;
        courseCode: string;
        courseTitle: string;
        department: string;
        batch: string;
        room: string;
        date: string;
        timeRange: string;
        status: 'accepting' | 'submission_closed' | 'closed';
        openedAtMs: number;
        eligibleCount: number;
        records: QRAttendanceRecord[];
      }
    >();

    facultySessions.forEach((sess) => {
      sheetMap.set(sess.id, {
        sessionId: sess.id,
        courseCode: sess.courseCode,
        courseTitle: sess.courseTitle,
        department: sess.department,
        batch: sess.batch,
        room: sess.room,
        date: sess.date,
        timeRange: sess.scheduledTimeRange,
        status: sess.status,
        openedAtMs: sess.openedAtMs,
        eligibleCount: sess.eligibleCount,
        records: [],
      });
    });

    facultyRecords.forEach((rec) => {
      const existing = sheetMap.get(rec.sessionId);
      if (existing) {
        existing.records.push(rec);
      } else {
        sheetMap.set(rec.sessionId, {
          sessionId: rec.sessionId,
          courseCode: rec.courseCode,
          courseTitle: rec.courseTitle,
          department: rec.department,
          batch: rec.batch,
          room: rec.room,
          date: rec.date,
          timeRange: rec.timeSlot,
          status: 'closed',
          openedAtMs: rec.serverTimestampMs,
          eligibleCount: 0,
          records: [rec],
        });
      }
    });

    return Array.from(sheetMap.values())
      .map((sheet) => {
        const sortedRecords = [...sheet.records].sort((a, b) => {
          if (a.status !== b.status) return a.status === 'Present' ? -1 : 1;
          return a.studentName.localeCompare(b.studentName);
        });
        const presentCount = sortedRecords.filter((r) => r.status === 'Present').length;
        const absentCount = sortedRecords.filter((r) => r.status === 'Absent').length;
        const totalStudents = Math.max(sheet.eligibleCount, sortedRecords.length);
        const rate = totalStudents > 0 ? Math.round((presentCount / totalStudents) * 100) : 0;
        return {
          ...sheet,
          records: sortedRecords,
          presentCount,
          absentCount,
          totalStudents,
          rate,
        };
      })
      .filter((sheet) => {
        const subjKey = `${sheet.courseCode} — ${sheet.courseTitle}`;
        if (subjectFilter !== 'ALL' && subjKey !== subjectFilter) return false;
        if (!q) return true;
        return (
          sheet.courseCode.toLowerCase().includes(q) ||
          sheet.courseTitle.toLowerCase().includes(q) ||
          sheet.batch.toLowerCase().includes(q) ||
          sheet.date.toLowerCase().includes(q) ||
          sheet.records.some(
            (r) =>
              r.studentName.toLowerCase().includes(q) ||
              r.enrollmentNo.toLowerCase().includes(q)
          )
        );
      })
      .sort((a, b) => b.openedAtMs - a.openedAtMs);
  }, [facultySessions, facultyRecords, searchQuery, subjectFilter]);

  // Default expand the latest lecture sheet so student names are immediately visible
  useEffect(() => {
    if (!expandedSessionId && lectureAttendanceSheets.length > 0) {
      setExpandedSessionId(lectureAttendanceSheets[0].sessionId);
    }
  }, [expandedSessionId, lectureAttendanceSheets]);

  const facultyAuditLogs = useMemo(() => {
    const sessionIds = new Set(facultySessions.map((s) => s.id));
    return qrAttendanceAuditLogs
      .filter((log) => role === 'Director' || sessionIds.has(log.sessionId) || log.actorUid === firebaseUser?.uid)
      .sort((a, b) => b.serverTimestampMs - a.serverTimestampMs);
  }, [qrAttendanceAuditLogs, facultySessions, role, firebaseUser?.uid]);

  const uniqueSubjects = useMemo(
    () => Array.from(new Set(facultyRecords.map((r) => `${r.courseCode} — ${r.courseTitle}`))),
    [facultyRecords]
  );

  const filteredRecords = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return facultyRecords.filter((r) => {
      const subjKey = `${r.courseCode} — ${r.courseTitle}`;
      if (subjectFilter !== 'ALL' && subjKey !== subjectFilter) return false;
      if (!q) return true;
      return (
        r.studentName.toLowerCase().includes(q) ||
        r.enrollmentNo.toLowerCase().includes(q) ||
        r.courseCode.toLowerCase().includes(q) ||
        r.courseTitle.toLowerCase().includes(q) ||
        r.sessionId.toLowerCase().includes(q)
      );
    });
  }, [facultyRecords, searchQuery, subjectFilter]);

  const subjectChartData = useMemo(() => {
    const map = new Map<string, { courseCode: string; title: string; present: number; absent: number }>();
    facultyRecords.forEach((r) => {
      const existing = map.get(r.courseCode) || {
        courseCode: r.courseCode,
        title: r.courseTitle,
        present: 0,
        absent: 0,
      };
      if (r.status === 'Present') existing.present += 1;
      else existing.absent += 1;
      map.set(r.courseCode, existing);
    });
    return Array.from(map.values()).map((item) => {
      const total = item.present + item.absent;
      return {
        ...item,
        total,
        rate: total > 0 ? Math.round((item.present / total) * 100) : 0,
      };
    });
  }, [facultyRecords]);

  const studentSummaryRows = useMemo(() => {
    const map = new Map<
      string,
      {
        studentId: string;
        studentName: string;
        enrollmentNo: string;
        department: string;
        present: number;
        absent: number;
      }
    >();
    filteredRecords.forEach((r) => {
      const entry = map.get(r.studentId) || {
        studentId: r.studentId,
        studentName: r.studentName,
        enrollmentNo: r.enrollmentNo,
        department: r.department,
        present: 0,
        absent: 0,
      };
      if (r.status === 'Present') entry.present += 1;
      else entry.absent += 1;
      map.set(r.studentId, entry);
    });
    return Array.from(map.values())
      .map((s) => {
        const total = s.present + s.absent;
        return { ...s, total, pct: total > 0 ? Math.round((s.present / total) * 100) : 0 };
      })
      .sort((a, b) => a.pct - b.pct);
  }, [filteredRecords]);

  // Countdown metrics for active QR stage
  const submissionRemainingSec = activeSession
    ? Math.max(0, Math.ceil((activeSession.submissionDeadlineMs - nowMs) / 1000))
    : 0;
  const sessionRemainingSec = activeSession
    ? Math.max(0, Math.ceil((activeSession.expiresAtMs - nowMs) / 1000))
    : 0;
  const tokenRemainingMs = tokenExpiresAtMs
    ? Math.max(0, tokenExpiresAtMs - nowMs)
    : QR_ROTATION_SECONDS * 1000;
  const tokenProgressFraction = Math.min(1, Math.max(0, tokenRemainingMs / (QR_ROTATION_SECONDS * 1000)));
  const tokenSecondsDisplay = Math.max(1, Math.ceil(tokenRemainingMs / 1000));

  const qrUrl = activeSession && currentToken ? buildStudentQRScanUrl(activeSession.id, currentToken) : '';

  const handleCopyLink = async () => {
    if (!qrUrl) return;
    try {
      await navigator.clipboard.writeText(qrUrl);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 1800);
    } catch {
      // Clipboard blocked in restricted iframe
    }
  };

  return (
    <div className="space-y-6">
      {/* Error Alert */}
      <AnimatePresence>
        {sessionError && (
          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            className="rounded-xl p-4 bg-rose-50/90 dark:bg-rose-950/35 border border-rose-200 dark:border-rose-800/70 flex items-start justify-between gap-3"
          >
            <div className="flex items-start gap-2.5 text-xs text-rose-900 dark:text-rose-100">
              <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold">QR Attendance Gate Notice</p>
                <p className="mt-0.5 text-rose-800 dark:text-rose-200/90">{sessionError}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setSessionError(null)}
              className="text-xs font-semibold text-rose-700 dark:text-rose-300 hover:underline cursor-pointer"
            >
              Dismiss
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* SECTION 1: LIVE DYNAMIC QR STAGE (WHEN ACTIVE) */}
      <AnimatePresence>
        {activeSession && (
          <motion.div
            initial={{ opacity: 0, scale: 0.98 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.98 }}
            className="rounded-2xl bg-white dark:bg-[#222832] border border-teal-200/80 dark:border-teal-800/60 shadow-lg overflow-hidden"
          >
            {/* Stage Header — Date & Time shown ONLY ONCE here for the lecture */}
            <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 bg-teal-50/60 dark:bg-teal-950/25 flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-xs font-semibold text-teal-700 dark:text-teal-300">
                  <span
                    className={`w-2 h-2 rounded-full ${
                      activeSession.status === 'accepting' && sessionRemainingSec > 0
                        ? 'bg-emerald-500 animate-pulse'
                        : 'bg-rose-500'
                    }`}
                  />
                  <span>
                    {activeSession.status === 'accepting' && sessionRemainingSec > 0
                      ? activeSession.isDemo
                        ? 'DEMO ATTENDANCE QR · VALID FOR 10 MINUTES FROM GENERATION'
                        : 'LIVE DYNAMIC QR · OPEN FOR 10 MINUTES FROM LECTURE START'
                      : '10-MINUTE QR WINDOW CLOSED · NO FURTHER ATTENDANCE ALLOWED'}
                  </span>
                </div>
                <h3 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white mt-0.5">
                  {activeSession.courseCode} · {activeSession.courseTitle}
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5 tabular-nums">
                  <span className="font-semibold text-slate-800 dark:text-slate-100">
                    {activeSession.date} · {activeSession.scheduledTimeRange}
                  </span>{' '}
                  · {activeSession.department} · Batch {activeSession.batch} · Room {activeSession.room}
                </p>
              </div>

              <div className="flex items-center gap-2">
                {activeSession.status !== 'closed' ? (
                  <button
                    type="button"
                    disabled={finalizing}
                    onClick={() => void runFinalizeOrClose(activeSession, 'close_session')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold shadow-xs transition-colors cursor-pointer disabled:opacity-60"
                  >
                    <Square className="w-3.5 h-3.5 fill-current" />
                    {finalizing ? 'Closing…' : 'Close QR & Mark Absents'}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setActiveSession(null)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-800 dark:bg-slate-700 text-white text-xs font-semibold cursor-pointer"
                  >
                    Close Stage
                  </button>
                )}
              </div>
            </div>

            <div className="p-5 sm:p-6 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* Left: Animated 5-Second Rotating QR Display */}
              <div className="lg:col-span-5 flex flex-col items-center text-center space-y-4">
                <div className="relative p-5 rounded-2xl bg-white border-2 border-slate-200 shadow-sm">
                  {activeSession.status === 'accepting' && sessionRemainingSec > 0 && qrUrl ? (
                    <motion.div
                      key={tokenWindowIndex}
                      initial={{ opacity: 0.7, scale: 0.98 }}
                      animate={{ opacity: 1, scale: 1 }}
                      transition={{ duration: 0.2 }}
                    >
                      <QRCodeSVG
                        value={qrUrl}
                        size={236}
                        level="M"
                        includeMargin={false}
                        bgColor="#ffffff"
                        fgColor="#0f172a"
                      />
                    </motion.div>
                  ) : (
                    <div className="w-[236px] h-[236px] flex flex-col items-center justify-center gap-2 bg-slate-50 rounded-xl text-slate-500">
                      <Lock className="w-10 h-10 text-rose-400" />
                      <p className="text-xs font-bold text-slate-700">10-Minute QR Window Closed</p>
                      <p className="text-[11px] px-4 text-slate-500">
                        Attendance submission is closed. Remaining eligible students are permanently marked ABSENT.
                      </p>
                    </div>
                  )}
                </div>

                {/* 5-Second Rotation Indicator */}
                {activeSession.status === 'accepting' && sessionRemainingSec > 0 && (
                  <div className="w-full max-w-[280px] space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="inline-flex items-center gap-1.5 font-semibold text-teal-700 dark:text-teal-300">
                        <RefreshCw className="w-3.5 h-3.5 animate-spin" style={{ animationDuration: '5s' }} />
                        Token Rotation
                      </span>
                      <span className="font-mono font-bold text-slate-700 dark:text-slate-200 tabular-nums">
                        {tokenSecondsDisplay}s · #{tokenWindowIndex % 10000}
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                      <div
                        className="h-full bg-teal-500 rounded-full transition-all duration-200"
                        style={{ width: `${tokenProgressFraction * 100}%` }}
                      />
                    </div>
                    <div className="flex items-center justify-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => void handleCopyLink()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                      >
                        {copiedUrl ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                        {copiedUrl ? 'Copied Live Scan URL' : 'Copy Current Token URL'}
                      </button>
                      <a
                        href={qrUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-teal-700 dark:text-teal-300 hover:bg-teal-50 dark:hover:bg-teal-950/40 transition-colors"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        Open
                      </a>
                    </div>
                  </div>
                )}
              </div>

              {/* Right: Unified 10-Min Countdown, Total Students & Live Student Names List */}
              <div className="lg:col-span-7 space-y-4">
                {/* Single 10-Minute Attendance Window Countdown */}
                <div
                  className={`rounded-xl p-4 border flex flex-wrap items-center justify-between gap-3 ${
                    sessionRemainingSec > 120
                      ? 'bg-emerald-50/70 dark:bg-emerald-950/25 border-emerald-200/80 dark:border-emerald-800/50'
                      : sessionRemainingSec > 0
                      ? 'bg-amber-50/80 dark:bg-amber-950/25 border-amber-200/80 dark:border-amber-800/50'
                      : 'bg-rose-50/80 dark:bg-rose-950/25 border-rose-200/80 dark:border-rose-800/50'
                  }`}
                >
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                      10-Minute QR Attendance Window
                    </p>
                    <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                      {sessionRemainingSec > 0
                        ? 'QR closes automatically at 00:00 and marks remaining students ABSENT.'
                        : 'Window closed · No student can mark attendance now.'}
                    </p>
                  </div>
                  <p className="text-3xl font-extrabold tabular-nums text-slate-900 dark:text-white">
                    {formatCountdown(Math.min(submissionRemainingSec, sessionRemainingSec))}
                  </p>
                </div>

                {/* Live Attendance Counters */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="rounded-xl p-3 bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700">
                    <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">Total Students</p>
                    <p className="text-xl font-extrabold tabular-nums text-slate-900 dark:text-white mt-0.5">
                      {activeTotalStudents}
                    </p>
                  </div>
                  <div className="rounded-xl p-3 bg-emerald-50/80 dark:bg-emerald-950/30 border border-emerald-200/70 dark:border-emerald-800/50">
                    <p className="text-[11px] font-semibold text-emerald-800 dark:text-emerald-300">Present</p>
                    <p className="text-xl font-extrabold tabular-nums text-emerald-950 dark:text-emerald-100 mt-0.5">
                      {activePresentCount}
                    </p>
                  </div>
                  <div className="rounded-xl p-3 bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200/70 dark:border-amber-800/50">
                    <p className="text-[11px] font-semibold text-amber-800 dark:text-amber-300">Awaiting Scan</p>
                    <p className="text-xl font-extrabold tabular-nums text-amber-950 dark:text-amber-100 mt-0.5">
                      {activePendingCount}
                    </p>
                  </div>
                  <div className="rounded-xl p-3 bg-rose-50/80 dark:bg-rose-950/30 border border-rose-200/70 dark:border-rose-800/50">
                    <p className="text-[11px] font-semibold text-rose-800 dark:text-rose-300">Absent</p>
                    <p className="text-xl font-extrabold tabular-nums text-rose-950 dark:text-rose-100 mt-0.5">
                      {activeAbsentCount}
                    </p>
                  </div>
                </div>

                {/* Live Lecture Student Roster (Names & Status only — Date & Time shown once in header above) */}
                <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 overflow-hidden">
                  <div className="px-4 py-2.5 bg-slate-50 dark:bg-slate-900/50 border-b border-slate-200/70 dark:border-slate-800 flex items-center justify-between text-xs">
                    <span className="font-bold text-slate-800 dark:text-slate-100">
                      Marked Students ({activePresentCount} Present / {activeTotalStudents} Total)
                    </span>
                    <span className="text-slate-500 dark:text-slate-400 tabular-nums">
                      Live sync
                    </span>
                  </div>
                  <div className="max-h-56 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                    {activeSessionRecords.length === 0 ? (
                      <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                        Waiting for students to scan the live QR code with their mobile camera or Google Lens…
                      </div>
                    ) : (
                      activeSessionRecords.map((rec, idx) => (
                        <div
                          key={rec.id}
                          className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs bg-white dark:bg-[#222832]"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span className="w-5 text-[11px] font-semibold text-slate-400 tabular-nums shrink-0">
                              {idx + 1}.
                            </span>
                            <div className="min-w-0">
                              <p className="font-semibold text-slate-900 dark:text-white truncate">
                                {rec.studentName}
                              </p>
                              <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                                {rec.enrollmentNo}
                              </p>
                            </div>
                          </div>
                          <span
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-bold shrink-0 ${
                              rec.status === 'Present'
                                ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-200'
                                : 'bg-rose-100 dark:bg-rose-950/60 text-rose-800 dark:text-rose-200'
                            }`}
                          >
                            {rec.status}
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* SECTION 2: TODAY'S ASSIGNED TIMETABLE LECTURES (QR OPENS AT START FOR 10 MINUTES ONLY) */}
      <div className="rounded-2xl bg-white dark:bg-[#252b35] border border-slate-200 dark:border-[#373e4b] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <QrCode className="w-4 h-4 text-teal-600 dark:text-teal-400" />
              Today&apos;s Assigned Lectures ({todayWeekday})
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Synced automatically with the ERP timetable. QR opens at the scheduled lecture start time for 10 minutes only, or generate a 10-minute Demo QR anytime for checking.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowDemoPicker((prev) => !prev)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-300/80 dark:border-amber-700/70 text-xs font-bold text-amber-800 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/50 transition-colors cursor-pointer"
            >
              <QrCode className="w-3.5 h-3.5" />
              {showDemoPicker ? 'Hide Demo QR' : 'Demo Attendance QR (10m)'}
            </button>
            {role === 'Director' && (
              <button
                type="button"
                onClick={() => setShowAllLectures((prev) => !prev)}
                className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                {showAllLectures ? 'Showing All Campus Lectures' : 'Show All Campus Lectures'}
              </button>
            )}
          </div>
        </div>

        {/* On-Demand Demo Attendance QR Bar (Any Timeslot, Valid Strictly 10 Minutes After Clicking Generate) */}
        <AnimatePresence>
          {showDemoPicker && (
            <motion.div
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              className="rounded-xl p-4 bg-amber-50/70 dark:bg-amber-950/25 border border-amber-200/80 dark:border-amber-800/60 flex flex-col md:flex-row md:items-end gap-3"
            >
              <div className="flex-1 min-w-0 space-y-1.5">
                <label
                  htmlFor="demo-qr-slot-select"
                  className="block text-xs font-bold text-amber-950 dark:text-amber-100"
                >
                  Select Lecture / Timeslot for Demo QR Check
                </label>
                <p className="text-[11px] text-amber-800/90 dark:text-amber-200/80">
                  Works at any timeslot for testing student scanning. The generated QR stays active for exactly 10 minutes from clicking Generate.
                </p>
                <select
                  id="demo-qr-slot-select"
                  value={selectedDemoSlotId}
                  onChange={(e) => setSelectedDemoSlotId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-white dark:bg-[#191d24] border border-amber-300/80 dark:border-amber-700/70 text-xs font-medium text-slate-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-500/40"
                >
                  <option value="INSTANT_DEMO">
                    Instant Demo Lecture (Current Time · 10-Min Check)
                  </option>
                  {assignedLectures.map((slot) => (
                    <option key={slot.id} value={slot.id}>
                      {slot.day} · {slot.time} — {slot.courseCode} {slot.courseTitle} ({slot.batch})
                    </option>
                  ))}
                </select>
              </div>

              <button
                type="button"
                disabled={Boolean(startingSlotId)}
                onClick={handleGenerateSelectedDemoQR}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold shadow-xs transition-colors cursor-pointer disabled:opacity-60 shrink-0"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                {startingSlotId?.startsWith('demo-')
                  ? 'Generating Demo QR…'
                  : 'Generate Demo QR (10 Min)'}
              </button>
            </motion.div>
          )}
        </AnimatePresence>

        {todayAssignedLectures.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-6 text-center space-y-2">
            <Calendar className="w-7 h-7 text-slate-400 mx-auto" />
            <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
              No assigned timetable lectures scheduled for {todayWeekday}.
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
              Add or assign today&apos;s lecture slots in the Timetable module under{' '}
              <span className="font-semibold">{resolvedFacultyName}</span> ({resolvedFacultyId}), or use{' '}
              <span className="font-semibold">Demo Attendance QR (10m)</span> above to test scanning anytime.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {todayAssignedLectures.map(({ slot, eligibility, eligibleStudents }) => {
              const isUnlocked = eligibility.state === 'unlocked';
              const isBefore = eligibility.state === 'before_start';
              const isRunningHere = activeSession?.timetableSlotId === slot.id && activeSession.status !== 'closed';

              return (
                <div
                  key={slot.id}
                  className={`rounded-xl p-4 border transition-all flex flex-col justify-between gap-4 ${
                    isRunningHere
                      ? 'bg-teal-50/60 dark:bg-teal-950/25 border-teal-300 dark:border-teal-700'
                      : isUnlocked
                      ? 'bg-emerald-50/40 dark:bg-emerald-950/15 border-emerald-200/80 dark:border-emerald-800/50'
                      : 'bg-slate-50/60 dark:bg-slate-900/30 border-slate-200/80 dark:border-slate-800'
                  }`}
                >
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-xs font-bold text-teal-700 dark:text-teal-300">
                        {slot.courseCode}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-md text-[11px] font-bold ${
                          isRunningHere
                            ? 'bg-teal-100 dark:bg-teal-900/60 text-teal-800 dark:text-teal-200'
                            : isUnlocked
                            ? 'bg-emerald-100 dark:bg-emerald-900/60 text-emerald-800 dark:text-emerald-200'
                            : isBefore
                            ? 'bg-sky-100 dark:bg-sky-900/60 text-sky-800 dark:text-sky-200'
                            : 'bg-rose-100/80 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300'
                        }`}
                      >
                        {isRunningHere
                          ? activeSession?.isDemo
                            ? 'Demo QR Live'
                            : 'QR Live'
                          : isUnlocked
                          ? 'QR Open (10m)'
                          : isBefore
                          ? 'Upcoming'
                          : 'QR Closed'}
                      </span>
                    </div>

                    <h4 className="text-sm font-bold text-slate-900 dark:text-white leading-snug">
                      {slot.courseTitle}
                    </h4>

                    <div className="text-xs text-slate-600 dark:text-slate-300 space-y-1">
                      <p className="tabular-nums font-medium">
                        {eligibility.displayRange} · Room {slot.room || 'TBA'}
                      </p>
                      <p className="text-[11px] font-semibold text-teal-700 dark:text-teal-300 tabular-nums">
                        QR Window: {eligibility.qrWindowRange}
                      </p>
                      <p className="text-slate-500 dark:text-slate-400">
                        {slot.batch} · {eligibleStudents.length} eligible students
                      </p>
                    </div>
                  </div>

                  <div className="space-y-2">
                    {isUnlocked ? (
                      <button
                        type="button"
                        disabled={startingSlotId === slot.id}
                        onClick={() => void handleStartQRSession(slot)}
                        className="w-full py-2.5 px-3 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-bold shadow-xs transition-colors flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                      >
                        <Play className="w-3.5 h-3.5 fill-current" />
                        {startingSlotId === slot.id
                          ? 'Opening Live QR…'
                          : isRunningHere
                          ? `QR Live · ${formatCountdown(eligibility.secondsRemainingInWindow)} left`
                          : `Show Live QR · ${formatCountdown(eligibility.secondsRemainingInWindow)} left`}
                      </button>
                    ) : isBefore ? (
                      <>
                        <div className="rounded-xl px-3 py-2 bg-slate-100 dark:bg-slate-800/80 text-xs text-slate-600 dark:text-slate-300 flex items-center justify-between">
                          <span className="flex items-center gap-1.5">
                            <Clock className="w-3.5 h-3.5" />
                            Opens in {formatCountdown(eligibility.secondsUntilStart)}
                          </span>
                          <span className="text-[11px] font-semibold">10m QR</span>
                        </div>
                        <button
                          type="button"
                          disabled={startingSlotId === `demo-${slot.id}`}
                          onClick={() => void handleStartQRSession(slot, true)}
                          className="w-full py-2 px-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 hover:bg-amber-100 dark:hover:bg-amber-900/50 border border-amber-300/80 dark:border-amber-700/70 text-amber-800 dark:text-amber-200 text-xs font-bold transition-colors flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                        >
                          <QrCode className="w-3.5 h-3.5" />
                          {startingSlotId === `demo-${slot.id}` ? 'Generating…' : 'Generate Demo QR (10m)'}
                        </button>
                      </>
                    ) : (
                      <>
                        <div className="rounded-xl px-3 py-2 bg-slate-100 dark:bg-slate-800/60 text-xs text-slate-500 dark:text-slate-400 text-center font-medium">
                          10-minute QR window closed
                        </div>
                        <button
                          type="button"
                          disabled={startingSlotId === `demo-${slot.id}`}
                          onClick={() => void handleStartQRSession(slot, true)}
                          className="w-full py-2 px-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 hover:bg-amber-100 dark:hover:bg-amber-900/50 border border-amber-300/80 dark:border-amber-700/70 text-amber-800 dark:text-amber-200 text-xs font-bold transition-colors flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                        >
                          <QrCode className="w-3.5 h-3.5" />
                          {startingSlotId === `demo-${slot.id}` ? 'Generating…' : 'Generate Demo QR (10m)'}
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {upcomingOtherDayLectures.length > 0 && (
          <div className="pt-2 border-t border-slate-100 dark:border-slate-800">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2">
              Other Assigned Timetable Days ({upcomingOtherDayLectures.length})
            </p>
            <div className="flex flex-wrap gap-2">
              {upcomingOtherDayLectures.slice(0, 8).map((slot) => (
                <div
                  key={slot.id}
                  className="px-3 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-900/40 border border-slate-200/70 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-300"
                >
                  <span className="font-bold text-slate-800 dark:text-slate-100">{slot.day}</span> ·{' '}
                  {slot.courseCode} ({slot.time})
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* SECTION 3: FACULTY ANALYTICS, RECORDS & DOWNLOADABLE REPORTS */}
      <div className="rounded-2xl bg-white dark:bg-[#252b35] border border-slate-200 dark:border-[#373e4b] p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              QR Attendance Records &amp; Immutable Audit Trail
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Permanent, server-verified records locked against modification after submission.
            </p>
          </div>
          <button
            type="button"
            disabled={filteredRecords.length === 0}
            onClick={() => exportQRAttendanceCSV(filteredRecords, `faculty-qr-attendance-${resolvedFacultyId}`)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-bold hover:opacity-90 disabled:opacity-40 transition-opacity cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Download CSV Report ({filteredRecords.length})
          </button>
        </div>

        {/* Sub-view Tabs & Filter Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex rounded-xl bg-slate-100 dark:bg-slate-900/60 p-1 gap-1">
            {(
              [
                { id: 'lectures', label: 'Lecture-wise', icon: BookOpen },
                { id: 'subjects', label: 'Subject-wise', icon: FileSpreadsheet },
                { id: 'students', label: 'Student-wise', icon: Users },
                { id: 'audit', label: 'Audit Logs', icon: History },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setRecordsView(tab.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                    recordsView === tab.id
                      ? 'bg-white dark:bg-[#2a313e] text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {tab.label}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search student, enrollment, course…"
                className="pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900/50 text-xs text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-500/30"
              />
            </div>
            {uniqueSubjects.length > 0 && (
              <select
                value={subjectFilter}
                onChange={(e) => setSubjectFilter(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900/50 text-xs text-slate-800 dark:text-slate-100"
              >
                <option value="ALL">All Subjects</option>
                {uniqueSubjects.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            )}
          </div>
        </div>

        {/* Sub-view 1: Lecture-wise Attendance Sheets (Date & Time once per lecture + Total Students + Student Names) */}
        {recordsView === 'lectures' && (
          <div className="space-y-3">
            {lectureAttendanceSheets.length === 0 ? (
              <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 px-4 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                No QR attendance lectures recorded yet. QR opens automatically at lecture start time for 10 minutes and scanned students will appear here immediately.
              </div>
            ) : (
              lectureAttendanceSheets.map((sheet) => {
                const isExpanded = expandedSessionId === sheet.sessionId;
                return (
                  <div
                    key={sheet.sessionId}
                    className="rounded-xl border border-slate-200/80 dark:border-slate-800 overflow-hidden bg-white dark:bg-[#222832]"
                  >
                    {/* Lecture Header: Date & Time shown ONLY ONCE here alongside Total Students */}
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedSessionId((prev) =>
                          prev === sheet.sessionId ? null : sheet.sessionId
                        )
                      }
                      className="w-full px-4 py-3.5 bg-slate-50/80 dark:bg-slate-900/50 hover:bg-slate-100/70 dark:hover:bg-slate-800/60 transition-colors flex flex-wrap items-center justify-between gap-3 text-left cursor-pointer"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-bold text-slate-900 dark:text-white">
                            {sheet.courseCode} · {sheet.courseTitle}
                          </span>
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold ${
                              sheet.status === 'accepting'
                                ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-200'
                                : 'bg-slate-200/80 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                            }`}
                          >
                            <Lock className="w-3 h-3" />
                            {sheet.status === 'accepting' ? 'Live' : 'Closed'}
                          </span>
                        </div>
                        <p className="text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                          <span className="font-semibold text-slate-800 dark:text-slate-100">
                            {sheet.date} · {sheet.timeRange}
                          </span>{' '}
                          · {sheet.batch} · Room {sheet.room}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 sm:gap-3 text-xs">
                        <div className="px-2.5 py-1 rounded-lg bg-slate-200/70 dark:bg-slate-800 text-slate-800 dark:text-slate-100 font-bold tabular-nums">
                          Total Students: {sheet.totalStudents}
                        </div>
                        <div className="px-2.5 py-1 rounded-lg bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-200 font-bold tabular-nums">
                          Present: {sheet.presentCount}
                        </div>
                        <div className="px-2.5 py-1 rounded-lg bg-rose-100 dark:bg-rose-950/60 text-rose-800 dark:text-rose-200 font-bold tabular-nums">
                          Absent: {sheet.absentCount}
                        </div>
                        <span className="font-extrabold tabular-nums text-slate-700 dark:text-slate-200">
                          {sheet.rate}%
                        </span>
                        {isExpanded ? (
                          <ChevronUp className="w-4 h-4 text-slate-400" />
                        ) : (
                          <ChevronDown className="w-4 h-4 text-slate-400" />
                        )}
                      </div>
                    </button>

                    {/* Student Names Roster for this Lecture (No repeated Date or Time columns) */}
                    {isExpanded && (
                      <div className="border-t border-slate-200/70 dark:border-slate-800 overflow-x-auto">
                        <table className="w-full text-left text-xs">
                          <thead className="bg-white dark:bg-[#222832] text-slate-500 dark:text-slate-400 border-b border-slate-100 dark:border-slate-800">
                            <tr>
                              <th className="px-4 py-2.5 font-bold w-12">#</th>
                              <th className="px-4 py-2.5 font-bold">Student Name</th>
                              <th className="px-4 py-2.5 font-bold">Enrollment No</th>
                              <th className="px-4 py-2.5 font-bold text-right">Status</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                            {sheet.records.length === 0 ? (
                              <tr>
                                <td
                                  colSpan={4}
                                  className="px-4 py-6 text-center text-slate-500 dark:text-slate-400"
                                >
                                  No students have marked attendance for this lecture yet.
                                </td>
                              </tr>
                            ) : (
                              sheet.records.map((rec, idx) => (
                                <tr
                                  key={rec.id}
                                  className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                                >
                                  <td className="px-4 py-2.5 text-slate-400 font-semibold tabular-nums">
                                    {idx + 1}
                                  </td>
                                  <td className="px-4 py-2.5 font-semibold text-slate-900 dark:text-white">
                                    {rec.studentName}
                                  </td>
                                  <td className="px-4 py-2.5 font-mono text-slate-600 dark:text-slate-300">
                                    {rec.enrollmentNo}
                                  </td>
                                  <td className="px-4 py-2.5 text-right">
                                    <span
                                      className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md font-bold ${
                                        rec.status === 'Present'
                                          ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-200'
                                          : 'bg-rose-100 dark:bg-rose-950/60 text-rose-800 dark:text-rose-200'
                                      }`}
                                    >
                                      {rec.status === 'Present' ? (
                                        <CheckCircle2 className="w-3 h-3" />
                                      ) : (
                                        <XCircle className="w-3 h-3" />
                                      )}
                                      {rec.status}
                                    </span>
                                  </td>
                                </tr>
                              ))
                            )}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        )}

        {/* Sub-view 2: Subject-wise Analytics */}
        {recordsView === 'subjects' && (
          <div className="space-y-4">
            {subjectChartData.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400 rounded-xl border border-slate-200/80 dark:border-slate-800">
                Subject-wise QR attendance charts will appear automatically as lectures are recorded.
              </div>
            ) : (
              <div className="h-64 w-full rounded-xl border border-slate-200/80 dark:border-slate-800 p-4 bg-slate-50/40 dark:bg-slate-900/30">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={subjectChartData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" opacity={0.2} />
                    <XAxis dataKey="courseCode" tick={{ fontSize: 11 }} />
                    <YAxis tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Bar dataKey="present" name="Present" fill="#34d399" radius={[6, 6, 0, 0]} />
                    <Bar dataKey="absent" name="Absent" fill="#fb7185" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>
        )}

        {/* Sub-view 3: Student-wise Breakdown */}
        {recordsView === 'students' && (
          <div className="overflow-x-auto rounded-xl border border-slate-200/80 dark:border-slate-800">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-900/60 text-slate-600 dark:text-slate-300 border-b border-slate-200/70 dark:border-slate-800">
                <tr>
                  <th className="px-4 py-3 font-bold">Student</th>
                  <th className="px-4 py-3 font-bold">Department</th>
                  <th className="px-4 py-3 font-bold">Present</th>
                  <th className="px-4 py-3 font-bold">Absent</th>
                  <th className="px-4 py-3 font-bold">Attendance %</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {studentSummaryRows.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-slate-500 dark:text-slate-400">
                      No matching student QR attendance records found.
                    </td>
                  </tr>
                ) : (
                  studentSummaryRows.map((row) => (
                    <tr key={row.studentId} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="px-4 py-3">
                        <p className="font-semibold text-slate-900 dark:text-white">{row.studentName}</p>
                        <p className="text-[11px] text-slate-500 font-mono">{row.enrollmentNo}</p>
                      </td>
                      <td className="px-4 py-3 text-slate-600 dark:text-slate-300">{row.department}</td>
                      <td className="px-4 py-3 font-bold tabular-nums text-emerald-700 dark:text-emerald-300">
                        {row.present}
                      </td>
                      <td className="px-4 py-3 font-bold tabular-nums text-rose-700 dark:text-rose-300">
                        {row.absent}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`px-2.5 py-0.5 rounded-md font-bold tabular-nums ${
                            row.pct >= 75
                              ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-200'
                              : row.pct >= 60
                              ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-200'
                              : 'bg-rose-100 dark:bg-rose-950/60 text-rose-800 dark:text-rose-200'
                          }`}
                        >
                          {row.pct}%
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        {/* Sub-view 4: Immutable Audit Logs */}
        {recordsView === 'audit' && (
          <div className="overflow-x-auto rounded-xl border border-slate-200/80 dark:border-slate-800">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-900/60 text-slate-600 dark:text-slate-300 border-b border-slate-200/70 dark:border-slate-800">
                <tr>
                  <th className="px-4 py-3 font-bold">Server Time</th>
                  <th className="px-4 py-3 font-bold">Event</th>
                  <th className="px-4 py-3 font-bold">Actor</th>
                  <th className="px-4 py-3 font-bold">Course</th>
                  <th className="px-4 py-3 font-bold">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {facultyAuditLogs.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-slate-500 dark:text-slate-400">
                      No QR audit log events recorded yet.
                    </td>
                  </tr>
                ) : (
                  facultyAuditLogs.slice(0, 60).map((log) => (
                    <tr key={log.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="px-4 py-2.5 tabular-nums text-slate-500 whitespace-nowrap">
                        {new Date(log.serverTimestampMs).toLocaleString()}
                      </td>
                      <td className="px-4 py-2.5">
                        <span
                          className={`px-2 py-0.5 rounded-md text-[10px] font-bold whitespace-nowrap ${
                            log.action.includes('BLOCKED')
                              ? 'bg-rose-100 dark:bg-rose-950/60 text-rose-800 dark:text-rose-200'
                              : log.action === 'STUDENT_MARKED_PRESENT'
                              ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-200'
                              : log.action === 'STUDENT_AUTO_MARKED_ABSENT'
                              ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-200'
                              : 'bg-sky-100 dark:bg-sky-950/60 text-sky-800 dark:text-sky-200'
                          }`}
                        >
                          {log.action.replace(/_/g, ' ')}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 font-medium text-slate-800 dark:text-slate-100">
                        {log.actorName} ({log.actorRole})
                      </td>
                      <td className="px-4 py-2.5 font-semibold text-slate-700 dark:text-slate-200">
                        {log.courseCode}
                      </td>
                      <td className="px-4 py-2.5 text-slate-600 dark:text-slate-300 max-w-md">
                        {log.details}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
