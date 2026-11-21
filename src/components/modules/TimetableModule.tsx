import React, { useState, useMemo } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Clock,
  MapPin,
  User,
  GraduationCap,
  X,
  BookOpen,
  ShieldCheck,
  CalendarDays,
  AlertTriangle,
} from 'lucide-react';
import { useERP } from '../../context/ERPContext';
import { TimetableSlot } from '../../types';
import {
  TimetableDay,
  detectTimetableConflicts,
  formatMinutesToTime,
  parseTimeToMinutes,
  parseSingleTimeString,
  overlapsLunchBreak,
  slotOverlapsLunchBreak,
  isWithinClassHours,
  slotWithinClassHours,
  CLASS_DAY_START_MIN,
  CLASS_DAY_END_MIN,
  CLASS_HOURS_LABEL,
  LUNCH_BREAK_START_MIN,
  LUNCH_BREAK_END_MIN,
  LUNCH_BREAK_LABEL,
} from '../timetable/TimetableTypes';
import { TimetableHeader } from '../timetable/TimetableHeader';
import { TimetableGrid } from '../timetable/TimetableGrid';
import { TimetableDayView } from '../timetable/TimetableDayView';
import { RightSideModal } from '../common/RightSideModal';
import { TimetableBlockModal } from '../timetable/TimetableBlockModal';
import { TimetableGeneratorModal } from '../timetable/TimetableGeneratorModal';
import { TimetableConflictsModal } from '../timetable/TimetableConflictsModal';

interface TimetableModuleProps {
  onOpenLecturePlan?: () => void;
}

export const TimetableModule: React.FC<TimetableModuleProps> = ({ onOpenLecturePlan }) => {
  const {
    timetableSlots,
    lecturePlans,
    addTimetableSlot,
    updateTimetableSlot,
    deleteTimetableSlot,
    batchSetTimetableSlots,
    role,
    faculty,
    currentUser,
  } = useERP();

  const isAdmin = role === 'Admin';
  const isFaculty = role === 'Faculty';
  const canEdit = isAdmin; // Strictly Admin only!

  // Faculty identity
  const currentFacultyId =
    currentUser?.idNumber || currentUser?.employeeId || currentUser?.facultyId || '';
  const currentFacultyEmail = currentUser?.email?.toLowerCase().trim() || '';
  const currentFacultyName = currentUser?.name?.toLowerCase().trim() || '';

  // Filters & Views
  const [selectedCategoryFilter, setSelectedCategoryFilter] = useState<string | null>(null);
  const [selectedBatch, setSelectedBatch] = useState<string>('ALL');
  const [selectedFacultyFilter, setSelectedFacultyFilter] = useState<string>('ALL');
  const [viewMode, setViewMode] = useState<'grid' | 'day' | 'agenda'>('grid');
  const [selectedDay, setSelectedDay] = useState<TimetableDay>('Monday');

  // Modals
  const [isGeneratorOpen, setIsGeneratorOpen] = useState(false);
  const [isBlockModalOpen, setIsBlockModalOpen] = useState(false);
  const [isConflictsOpen, setIsConflictsOpen] = useState(false);
  const [editingSlot, setEditingSlot] = useState<Partial<TimetableSlot> | null>(null);
  const [viewingSlotDetail, setViewingSlotDetail] = useState<TimetableSlot | null>(null);
  const [lunchWarning, setLunchWarning] = useState<string | null>(null);

  const showLunchBreakBlockedNotice = (reason?: string) => {
    const msg =
      reason ||
      `Daily Lunch Break (${LUNCH_BREAK_LABEL}) is reserved across all weekdays. Lectures cannot be assigned, moved, or extended into this time slot.`;
    setLunchWarning(msg);
    window.setTimeout(() => {
      setLunchWarning((prev) => (prev === msg ? null : prev));
    }, 5000);
  };

  // Available batches
  const availableBatches = useMemo(() => {
    const set = new Set<string>();
    timetableSlots.forEach((s) => {
      if (s.batch && s.batch !== 'All Batches') set.add(s.batch);
    });
    return Array.from(set);
  }, [timetableSlots]);

  // Active slots filtered according to Role & Selection
  // Faculty only sees periods assigned to them by Admin!
  const visibleSlots = useMemo(() => {
    if (isFaculty) {
      return timetableSlots.filter((slot) => {
        if (slot.facultyId && currentFacultyId && slot.facultyId.toLowerCase() === currentFacultyId.toLowerCase()) {
          return true;
        }
        if (slot.facultyEmail && currentFacultyEmail && slot.facultyEmail.toLowerCase() === currentFacultyEmail) {
          return true;
        }
        if (slot.instructor && currentFacultyName) {
          const slotInst = slot.instructor.toLowerCase();
          if (slotInst.includes(currentFacultyName) || currentFacultyName.includes(slotInst)) {
            return true;
          }
        }
        return false;
      });
    }

    if (isAdmin && selectedFacultyFilter !== 'ALL') {
      return timetableSlots.filter(
        (slot) => slot.facultyId === selectedFacultyFilter || slot.instructor === selectedFacultyFilter
      );
    }

    return timetableSlots;
  }, [
    timetableSlots,
    isFaculty,
    isAdmin,
    currentFacultyId,
    currentFacultyEmail,
    currentFacultyName,
    selectedFacultyFilter,
  ]);

  // Detected conflicts
  const conflicts = useMemo(() => {
    return detectTimetableConflicts(timetableSlots);
  }, [timetableSlots]);

  // Handler: Click empty slot to add (Admin only)
  const handleAddAtSlot = (day: TimetableDay, timeStr: string) => {
    if (!isAdmin) return;
    const rawStartMin = parseSingleTimeString(timeStr);
    const startMin = Math.max(CLASS_DAY_START_MIN, rawStartMin);
    if (startMin >= LUNCH_BREAK_START_MIN && startMin < LUNCH_BREAK_END_MIN) {
      showLunchBreakBlockedNotice();
      return;
    }
    if (startMin >= CLASS_DAY_END_MIN) {
      showLunchBreakBlockedNotice(`Classes are strictly allowed only between ${CLASS_HOURS_LABEL}.`);
      return;
    }

    // Automatically clamp default duration so it never crosses 1:00 PM Lunch Break or 4:45 PM end of day
    let defaultDuration = 90;
    if (startMin < LUNCH_BREAK_START_MIN && startMin + defaultDuration > LUNCH_BREAK_START_MIN) {
      defaultDuration = Math.max(30, LUNCH_BREAK_START_MIN - startMin);
    }
    if (startMin + defaultDuration > CLASS_DAY_END_MIN) {
      defaultDuration = Math.max(30, CLASS_DAY_END_MIN - startMin);
    }

    setSelectedDay(day);
    setEditingSlot({
      day,
      time: `${formatMinutesToTime(startMin)} - ${formatMinutesToTime(startMin + defaultDuration)}`,
      startTime: formatMinutesToTime(startMin),
      endTime: formatMinutesToTime(startMin + defaultDuration),
      courseCode: '',
      courseTitle: '',
      instructor: faculty[0]?.name || 'Faculty Member',
      facultyId: faculty[0]?.employeeId || '',
      facultyEmail: faculty[0]?.email || '',
      room: 'Hall 101',
      batch: selectedBatch !== 'ALL' ? selectedBatch : 'Class CS-A',
      type: 'Lecture',
      colorTheme: 'pastel-blue',
      durationMinutes: defaultDuration,
    });
    setIsBlockModalOpen(true);
  };

  // Handler: Click slot
  const handleSlotClick = (slot: TimetableSlot) => {
    if (isAdmin) {
      setEditingSlot(slot);
      setIsBlockModalOpen(true);
    } else {
      setViewingSlotDetail(slot);
    }
  };

  // Handler: Save slot (Admin only)
  const handleSaveSlot = (slotData: Omit<TimetableSlot, 'id'> & { id?: string }) => {
    if (!isAdmin) return;
    if (slotOverlapsLunchBreak(slotData.time, slotData.durationMinutes)) {
      showLunchBreakBlockedNotice();
      return;
    }
    if (!slotWithinClassHours(slotData.time, slotData.durationMinutes)) {
      showLunchBreakBlockedNotice(`Classes are strictly allowed only between ${CLASS_HOURS_LABEL}.`);
      return;
    }
    if (slotData.id) {
      updateTimetableSlot(slotData.id, slotData);
    } else {
      addTimetableSlot(slotData);
    }
    setIsBlockModalOpen(false);
    setEditingSlot(null);
  };

  // Handler: Delete slot (Admin only)
  const handleDeleteSlot = (id: string) => {
    if (!isAdmin) return;
    deleteTimetableSlot(id);
    if (editingSlot?.id === id) {
      setIsBlockModalOpen(false);
      setEditingSlot(null);
    }
  };

  // Handler: Resize slot duration (Admin only)
  const handleResizeSlot = (id: string, newDuration: number) => {
    if (!isAdmin) return;
    const slot = timetableSlots.find((s) => s.id === id);
    if (!slot) return;

    let startMin = CLASS_DAY_START_MIN;
    if (slot.startTime) {
      startMin = parseSingleTimeString(slot.startTime);
    } else if (slot.time) {
      const parsed = parseTimeToMinutes(slot.time);
      startMin = parsed.start;
    }

    const endMin = startMin + newDuration;
    if (overlapsLunchBreak(startMin, endMin)) {
      showLunchBreakBlockedNotice(
        `Cannot extend "${slot.courseCode || slot.courseTitle}" into the mandatory ${LUNCH_BREAK_LABEL} Lunch Break.`
      );
      return;
    }
    if (!isWithinClassHours(startMin, endMin)) {
      showLunchBreakBlockedNotice(
        `Cannot extend "${slot.courseCode || slot.courseTitle}" past official class hours (${CLASS_HOURS_LABEL}).`
      );
      return;
    }

    const newTime = `${formatMinutesToTime(startMin)} - ${formatMinutesToTime(endMin)}`;

    updateTimetableSlot(id, {
      durationMinutes: newDuration,
      time: newTime,
      startTime: formatMinutesToTime(startMin),
      endTime: formatMinutesToTime(endMin),
    });
  };

  // Handler: Move slot (Admin only)
  const handleMoveSlot = (id: string, newDay: TimetableDay, newStartTimeMinutes: number) => {
    if (!isAdmin) return;
    const slot = timetableSlots.find((s) => s.id === id);
    if (!slot) return;

    const duration = slot.durationMinutes || 90;
    const newEndTimeMinutes = newStartTimeMinutes + duration;
    if (overlapsLunchBreak(newStartTimeMinutes, newEndTimeMinutes)) {
      showLunchBreakBlockedNotice(
        `Cannot move "${slot.courseCode || slot.courseTitle}" into the mandatory ${LUNCH_BREAK_LABEL} Lunch Break.`
      );
      return;
    }
    if (!isWithinClassHours(newStartTimeMinutes, newEndTimeMinutes)) {
      showLunchBreakBlockedNotice(
        `Cannot move "${slot.courseCode || slot.courseTitle}" outside official class hours (${CLASS_HOURS_LABEL}).`
      );
      return;
    }

    const newTime = `${formatMinutesToTime(newStartTimeMinutes)} - ${formatMinutesToTime(
      newEndTimeMinutes
    )}`;

    updateTimetableSlot(id, {
      day: newDay,
      time: newTime,
      startTime: formatMinutesToTime(newStartTimeMinutes),
      endTime: formatMinutesToTime(newEndTimeMinutes),
    });
  };

  // Handler: Apply generated schedule (Admin only)
  const handleApplyGeneratedSchedule = (
    newSlots: TimetableSlot[],
    mode: 'replace' | 'merge'
  ) => {
    if (!isAdmin) return;
    const safeSlots = newSlots.filter(
      (s) =>
        !slotOverlapsLunchBreak(s.time, s.durationMinutes) &&
        slotWithinClassHours(s.time, s.durationMinutes)
    );
    if (mode === 'replace') {
      batchSetTimetableSlots(safeSlots);
    } else {
      batchSetTimetableSlots([...safeSlots, ...timetableSlots]);
    }
  };

  const handlePrint = () => {
    window.print();
  };

  return (
    <div className="space-y-4 md:space-y-5 animate-in fade-in duration-200">
      {/* Timetable Header */}
      <TimetableHeader
        onOpenGenerator={() => setIsGeneratorOpen(true)}
        onOpenAddModal={() => {
          if (!isAdmin) return;
          setEditingSlot({
            day: 'Monday',
            time: '09:15 AM - 10:45 AM',
            startTime: '09:15 AM',
            endTime: '10:45 AM',
            courseCode: '',
            courseTitle: '',
            instructor: faculty[0]?.name || 'Faculty Member',
            facultyId: faculty[0]?.employeeId || '',
            facultyEmail: faculty[0]?.email || '',
            room: 'Hall 101',
            batch: 'Class CS-A',
            type: 'Lecture',
            colorTheme: 'pastel-blue',
            durationMinutes: 90,
          });
          setIsBlockModalOpen(true);
        }}
        onPrint={handlePrint}
        selectedCategoryFilter={selectedCategoryFilter}
        onSelectCategoryFilter={(cat) => setSelectedCategoryFilter(cat)}
        selectedBatch={selectedBatch}
        onSelectBatch={(b) => setSelectedBatch(b)}
        availableBatches={availableBatches}
        selectedFacultyFilter={selectedFacultyFilter}
        onSelectFacultyFilter={(fId) => setSelectedFacultyFilter(fId)}
        facultyList={faculty}
        conflictCount={conflicts.length}
        onOpenConflicts={() => setIsConflictsOpen(true)}
        viewMode={viewMode}
        onChangeViewMode={(mode) => setViewMode(mode)}
        isAdmin={isAdmin}
        isFaculty={isFaculty}
        facultyId={currentFacultyId}
        facultyName={currentUser?.name}
        totalSlots={visibleSlots.length}
        onOpenLecturePlan={onOpenLecturePlan}
        lecturePlanCount={lecturePlans.length}
        missedLectureCount={lecturePlans.filter((p) => p.status === 'missed').length}
      />

      {/* Faculty Notice: Read-only assigned schedule */}
      {isFaculty && (
        <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-[#2b2b2b] border border-slate-200 dark:border-[#4d4d4d] flex items-center justify-between text-xs text-slate-700 dark:text-slate-200">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span className="font-semibold">
              Assigned to {currentUser?.name} [{currentFacultyId || 'FAC-OFFICIAL'}]. Timetable is managed exclusively by University Administration.
            </span>
          </div>
          <span className="text-[11px] font-bold text-slate-400 hidden sm:inline">
            Read Only
          </span>
        </div>
      )}

      {/* Lunch Break Restriction Warning Banner */}
      <AnimatePresence>
        {lunchWarning && (
          <motion.div
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            className="p-3.5 rounded-2xl bg-rose-50 dark:bg-rose-950/50 border border-rose-300 dark:border-rose-700 flex items-center justify-between gap-3 text-xs font-bold text-rose-900 dark:text-rose-100"
          >
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
              <span>{lunchWarning}</span>
            </div>
            <button
              type="button"
              onClick={() => setLunchWarning(null)}
              className="p-1 rounded-lg hover:bg-rose-200/60 dark:hover:bg-rose-900/60 cursor-pointer shrink-0"
              aria-label="Dismiss lunch break warning"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Info Banner when no classes scheduled yet (grid still renders with Daily Lunch Break 1-2 PM) */}
      {visibleSlots.length === 0 && (
        <div className="p-3.5 rounded-2xl bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-700/50 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-amber-950 dark:text-amber-100">
          <div className="flex items-center gap-2">
            <CalendarDays className="w-4 h-4 text-amber-700 dark:text-amber-300 shrink-0" />
            <span className="font-semibold">
              {isFaculty
                ? `No teaching periods assigned to your faculty ID (${currentFacultyId || 'Faculty'}) yet. Daily Lunch Break (${LUNCH_BREAK_LABEL}) is shown across all weekdays.`
                : `No lectures scheduled yet. Click any open slot outside the mandatory ${LUNCH_BREAK_LABEL} Lunch Break or use the Generator.`}
            </span>
          </div>
          {isAdmin && (
            <button
              type="button"
              onClick={() => {
                setEditingSlot({
                  day: 'Monday',
                  time: '09:15 AM - 10:45 AM',
                  startTime: '09:15 AM',
                  endTime: '10:45 AM',
                  courseCode: '',
                  courseTitle: '',
                  instructor: faculty[0]?.name || 'Faculty Member',
                  facultyId: faculty[0]?.employeeId || '',
                  facultyEmail: faculty[0]?.email || '',
                  room: 'Hall 101',
                  batch: 'Class CS-A',
                  type: 'Lecture',
                  colorTheme: 'pastel-blue',
                  durationMinutes: 90,
                });
                setIsBlockModalOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-brand text-white text-xs font-bold hover:bg-brand-hover cursor-pointer shrink-0 self-start sm:self-center"
            >
              <span>Add Schedule Period</span>
            </button>
          )}
        </div>
      )}

      {/* Main View: 5-Day Grid vs Day Focus (Always displays daily 1:00 PM - 2:00 PM Lunch Break) */}
      {viewMode === 'grid' ? (
        <TimetableGrid
          slots={visibleSlots}
          onSlotClick={handleSlotClick}
          onSlotEdit={handleSlotClick}
          onSlotDelete={handleDeleteSlot}
          onSlotResize={handleResizeSlot}
          onSlotMove={handleMoveSlot}
          onAddAtSlot={handleAddAtSlot}
          canEdit={canEdit}
          categoryFilter={selectedCategoryFilter}
          batchFilter={selectedBatch}
        />
      ) : (
        <TimetableDayView
          selectedDay={selectedDay}
          onSelectDay={(day) => setSelectedDay(day)}
          slots={visibleSlots}
          onSlotClick={handleSlotClick}
          onSlotEdit={handleSlotClick}
          onSlotDelete={handleDeleteSlot}
          onAddAtSlot={handleAddAtSlot}
          canEdit={canEdit}
          categoryFilter={selectedCategoryFilter}
          batchFilter={selectedBatch}
        />
      )}

      {/* Admin Only: Auto-Generator Modal */}
      {isAdmin && (
        <TimetableGeneratorModal
          isOpen={isGeneratorOpen}
          onClose={() => setIsGeneratorOpen(false)}
          onApplySchedule={handleApplyGeneratedSchedule}
          existingCount={timetableSlots.length}
          facultyList={faculty}
        />
      )}

      {/* Admin Only: Add / Edit Block Modal with Interactive Clock */}
      {isAdmin && (
        <TimetableBlockModal
          isOpen={isBlockModalOpen}
          onClose={() => {
            setIsBlockModalOpen(false);
            setEditingSlot(null);
          }}
          onSave={handleSaveSlot}
          onDelete={handleDeleteSlot}
          initialSlot={editingSlot}
          allSlots={timetableSlots}
          facultyList={faculty}
        />
      )}

      {/* Admin Only: Conflict Inspector Modal */}
      {isAdmin && (
        <TimetableConflictsModal
          isOpen={isConflictsOpen}
          onClose={() => setIsConflictsOpen(false)}
          conflicts={conflicts}
          onEditSlot={(slot) => {
            setEditingSlot(slot);
            setIsBlockModalOpen(true);
          }}
          onDeleteSlot={handleDeleteSlot}
        />
      )}

      {/* Faculty / Student Read-Only Detail Modal */}
      <RightSideModal
        isOpen={Boolean(viewingSlotDetail)}
        onClose={() => setViewingSlotDetail(null)}
        maxWidthClass="max-w-md"
        panelClassName="bg-white dark:bg-[#2b2b2b] rounded-3xl border border-slate-200 dark:border-[#525252] shadow-2xl p-5 sm:p-6 space-y-4 text-slate-900 dark:text-white"
      >
        {viewingSlotDetail && (
          <>
              <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-[#404040]">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs font-black px-2.5 py-1 rounded-xl bg-brand text-white">
                    {viewingSlotDetail.courseCode}
                  </span>
                  <span className="text-xs font-bold text-slate-400">
                    {viewingSlotDetail.type}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setViewingSlotDetail(null)}
                  className="p-1.5 rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-[#3d3d3d]"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div>
                <h3 className="text-base sm:text-lg font-black tracking-tight text-slate-950 dark:text-white">
                  {viewingSlotDetail.courseTitle}
                </h3>
              </div>

              <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-[#404040] text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-slate-500 flex items-center gap-1.5">
                    <CalendarDays className="w-3.5 h-3.5" />
                    <span>Day & Time</span>
                  </span>
                  <span className="font-bold text-slate-900 dark:text-white">
                    {viewingSlotDetail.day} · {viewingSlotDetail.time}
                  </span>
                </div>

                <div className="flex items-center justify-between">
                  <span className="text-slate-500 flex items-center gap-1.5">
                    <MapPin className="w-3.5 h-3.5" />
                    <span>Room / Venue</span>
                  </span>
                  <span className="font-bold text-slate-900 dark:text-white">
                    {viewingSlotDetail.room}
                  </span>
                </div>

                <div className="flex items-center justify-between">
                  <span className="text-slate-500 flex items-center gap-1.5">
                    <User className="w-3.5 h-3.5" />
                    <span>Assigned Faculty</span>
                  </span>
                  <span className="font-bold text-slate-900 dark:text-white">
                    {viewingSlotDetail.instructor} {viewingSlotDetail.facultyId ? `(${viewingSlotDetail.facultyId})` : ''}
                  </span>
                </div>

                <div className="flex items-center justify-between">
                  <span className="text-slate-500 flex items-center gap-1.5">
                    <GraduationCap className="w-3.5 h-3.5" />
                    <span>Class</span>
                  </span>
                  <span className="font-bold text-slate-900 dark:text-white">
                    {viewingSlotDetail.batch}
                  </span>
                </div>
              </div>

              <div className="pt-3 border-t border-slate-100 dark:border-[#404040] flex justify-end">
                <button
                  type="button"
                  onClick={() => setViewingSlotDetail(null)}
                  className="px-5 py-2 rounded-2xl bg-brand text-white text-xs font-bold"
                >
                  Close
                </button>
              </div>
          </>
        )}
      </RightSideModal>
    </div>
  );
};
