import { TimetableSlot, LecturePlanItem } from '../types';
import {
  parseTimeToMinutes,
  slotOverlapsLunchBreak,
  getLectureSlotDurationHours,
  inferSlotProgramAndSemester,
} from '../components/timetable/TimetableTypes';

export interface GovernmentHoliday {
  date: string; // YYYY-MM-DD
  name: string;
}

// Comprehensive Gazetted Government Holidays Calendar (2025 - 2028)
export const GOVERNMENT_HOLIDAYS_BY_DATE: Record<string, string> = {
  // 2025
  '2025-01-26': 'Republic Day',
  '2025-02-26': 'Maha Shivaratri',
  '2025-03-14': 'Holi',
  '2025-03-31': 'Id-ul-Fitr (Eid)',
  '2025-04-10': 'Mahavir Jayanti',
  '2025-04-14': 'Dr. B. R. Ambedkar Jayanti',
  '2025-04-18': 'Good Friday',
  '2025-05-12': 'Buddha Purnima',
  '2025-06-07': 'Id-ul-Zuha (Bakrid)',
  '2025-07-06': 'Muharram',
  '2025-08-15': 'Independence Day',
  '2025-08-16': 'Janmashtami',
  '2025-09-05': 'Milad-un-Nabi',
  '2025-10-02': 'Mahatma Gandhi Jayanti / Dussehra',
  '2025-10-20': 'Diwali (Deepavali)',
  '2025-11-05': 'Guru Nanak Jayanti',
  '2025-12-25': 'Christmas Day',

  // 2026
  '2026-01-01': 'New Year Holiday',
  '2026-01-26': 'Republic Day',
  '2026-02-15': 'Maha Shivaratri',
  '2026-03-04': 'Holi',
  '2026-03-21': 'Id-ul-Fitr (Eid)',
  '2026-03-26': 'Ram Navami',
  '2026-03-31': 'Mahavir Jayanti',
  '2026-04-03': 'Good Friday',
  '2026-04-14': 'Dr. B. R. Ambedkar Jayanti',
  '2026-05-01': 'Buddha Purnima / May Day',
  '2026-05-27': 'Id-ul-Zuha (Bakrid)',
  '2026-06-26': 'Muharram',
  '2026-08-15': 'Independence Day',
  '2026-08-26': 'Milad-un-Nabi',
  '2026-09-04': 'Janmashtami',
  '2026-10-02': 'Mahatma Gandhi Jayanti',
  '2026-10-20': 'Dussehra (Vijaya Dashami)',
  '2026-11-08': 'Diwali (Deepavali)',
  '2026-11-24': 'Guru Nanak Jayanti',
  '2026-12-25': 'Christmas Day',

  // 2027
  '2027-01-01': 'New Year Holiday',
  '2027-01-26': 'Republic Day',
  '2027-03-06': 'Maha Shivaratri',
  '2027-03-10': 'Id-ul-Fitr (Eid)',
  '2027-03-22': 'Holi',
  '2027-03-26': 'Good Friday',
  '2027-04-14': 'Dr. B. R. Ambedkar Jayanti',
  '2027-04-15': 'Ram Navami',
  '2027-04-19': 'Mahavir Jayanti',
  '2027-05-17': 'Id-ul-Zuha (Bakrid)',
  '2027-05-20': 'Buddha Purnima',
  '2027-06-16': 'Muharram',
  '2027-08-15': 'Independence Day',
  '2027-08-25': 'Janmashtami',
  '2027-10-02': 'Mahatma Gandhi Jayanti',
  '2027-10-10': 'Dussehra (Vijaya Dashami)',
  '2027-10-29': 'Diwali (Deepavali)',
  '2027-11-14': 'Guru Nanak Jayanti',
  '2027-12-25': 'Christmas Day',

  // 2028
  '2028-01-01': 'New Year Holiday',
  '2028-01-26': 'Republic Day',
  '2028-03-11': 'Holi',
  '2028-04-14': 'Dr. B. R. Ambedkar Jayanti / Good Friday',
  '2028-08-15': 'Independence Day',
  '2028-10-02': 'Mahatma Gandhi Jayanti',
  '2028-12-25': 'Christmas Day',
};

// Fixed annual national government holidays for any year outside 2025-2028
const FIXED_ANNUAL_GOV_HOLIDAYS: Record<string, string> = {
  '01-26': 'Republic Day',
  '04-14': 'Dr. B. R. Ambedkar Jayanti',
  '08-15': 'Independence Day',
  '10-02': 'Mahatma Gandhi Jayanti',
  '12-25': 'Christmas Day',
};

const WEEKDAY_NAMES = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const;

export function formatIsoDateLocal(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getGovernmentHolidayName(
  isoDate: string,
  customHolidays: Record<string, string> = {}
): string | null {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return null;
  if (customHolidays[isoDate]) return customHolidays[isoDate];
  if (GOVERNMENT_HOLIDAYS_BY_DATE[isoDate]) return GOVERNMENT_HOLIDAYS_BY_DATE[isoDate];
  const mmdd = isoDate.slice(5);
  return FIXED_ANNUAL_GOV_HOLIDAYS[mmdd] || null;
}

export function isWeekendIso(isoDate: string): { isWeekend: boolean; dayName: string } {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) {
    return { isWeekend: false, dayName: '' };
  }
  const d = new Date(`${isoDate}T00:00:00`);
  if (Number.isNaN(d.getTime())) return { isWeekend: false, dayName: '' };
  const dow = d.getDay();
  return {
    isWeekend: dow === 0 || dow === 6,
    dayName: WEEKDAY_NAMES[dow],
  };
}

export function getUpcomingGovernmentHolidays(
  fromIso: string,
  count = 10,
  customHolidays: Record<string, string> = {}
): GovernmentHoliday[] {
  const merged: Record<string, string> = {
    ...GOVERNMENT_HOLIDAYS_BY_DATE,
    ...customHolidays,
  };
  return Object.entries(merged)
    .filter(([date]) => date >= fromIso)
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(0, count)
    .map(([date, name]) => ({ date, name }));
}

/**
 * Filter a faculty's timetable slots for a given Course/Program, Semester, and optional Subject.
 * Strictly returns only non-Break, non-Lunch, valid 1-hour or 2-hour timetable slots.
 */
export function getMatchingTimetableSlotsForSyllabus(
  facultySlots: TimetableSlot[],
  options: {
    program?: string;
    semester?: number;
    subjectName?: string;
    courseCode?: string;
  }
): {
  slots: TimetableSlot[];
  matchLevel: 'subject' | 'course-semester' | 'faculty-all' | 'none';
} {
  const validSlots = facultySlots.filter((s) => {
    if (s.type === 'Break') return false;
    if (slotOverlapsLunchBreak(s.time, s.durationMinutes)) return false;
    // Allow 1-hr or 2-hr slots (if durationMinutes exists, validate; else check time string)
    const hrs = getLectureSlotDurationHours(s.time);
    const dur = s.durationMinutes;
    return hrs === 1 || hrs === 2 || dur === 60 || dur === 120;
  });

  if (validSlots.length === 0) {
    return { slots: [], matchLevel: 'none' };
  }

  const cleanProg = (options.program || '').trim().toLowerCase();
  const targetSem = options.semester ? Number(options.semester) : 0;
  const cleanSub = (options.subjectName || '').trim().toLowerCase();
  const cleanCode = (options.courseCode || '').trim().toLowerCase();

  // 1. Exact subject + semester (+ program if provided) match
  if (cleanSub || cleanCode) {
    const subjectMatches = validSlots.filter((s) => {
      const meta = inferSlotProgramAndSemester(s);
      const progOk = !cleanProg || meta.program.toLowerCase() === cleanProg;
      const semOk = !targetSem || meta.semester === targetSem;
      const titleOk =
        Boolean(cleanSub) &&
        ((s.courseTitle || '').trim().toLowerCase() === cleanSub ||
          (s.courseTitle || '').trim().toLowerCase().includes(cleanSub) ||
          cleanSub.includes((s.courseTitle || '').trim().toLowerCase()));
      const codeOk =
        Boolean(cleanCode) && (s.courseCode || '').trim().toLowerCase() === cleanCode;
      return progOk && semOk && (titleOk || codeOk);
    });
    if (subjectMatches.length > 0) {
      return { slots: subjectMatches, matchLevel: 'subject' };
    }
  }

  // 2. Course + Semester match
  if (cleanProg || targetSem) {
    const courseSemMatches = validSlots.filter((s) => {
      const meta = inferSlotProgramAndSemester(s);
      const progOk = !cleanProg || meta.program.toLowerCase() === cleanProg;
      const semOk = !targetSem || meta.semester === targetSem;
      return progOk && semOk;
    });
    if (courseSemMatches.length > 0) {
      return { slots: courseSemMatches, matchLevel: 'course-semester' };
    }
  }

  return { slots: validSlots, matchLevel: 'faculty-all' };
}

export interface DetectedSyllabusTopic {
  unit: string;
  topicName: string;
}

export interface ScheduledSyllabusLecture {
  unit: string;
  topicName: string;
  date: string; // YYYY-MM-DD
  weekday: string;
  timeSlot: string;
  room?: string;
  courseCode?: string;
  courseTitle?: string;
  program?: string;
  semester?: number;
}

export interface SkippedDateNotice {
  date: string;
  weekday: string;
  reason: string;
  type: 'holiday' | 'weekend' | 'occupied';
}

export interface ScheduleSyllabusResult {
  scheduled: ScheduledSyllabusLecture[];
  skippedHolidays: SkippedDateNotice[];
  skippedOccupiedCount: number;
  weeklyLecturesCount: number;
  activeWeekdays: string[];
}

/**
 * Automatically assigns dates & time slots to AI-detected syllabus topics based strictly on:
 * - The faculty's actual weekly timetable slots (exact number of lectures per day)
 * - No Saturdays or Sundays
 * - No Government Holidays (or custom campus holidays)
 * - No date that lacks a scheduled lecture in the timetable
 */
export function scheduleSyllabusTopics(params: {
  topics: DetectedSyllabusTopic[];
  timetableSlots: TimetableSlot[];
  startDateIso: string;
  existingPlans?: LecturePlanItem[];
  skipOccupiedSlots?: boolean;
  customHolidays?: Record<string, string>;
  program?: string;
  semester?: number;
  subjectName?: string;
  courseCode?: string;
}): ScheduleSyllabusResult {
  const {
    topics,
    timetableSlots,
    startDateIso,
    existingPlans = [],
    skipOccupiedSlots = true,
    customHolidays = {},
    program,
    semester,
    subjectName,
    courseCode,
  } = params;

  // Group slots by weekday (Monday - Friday only) and sort chronologically within each day
  const slotsByDay: Record<string, TimetableSlot[]> = {};
  const validWeekdays = new Set(['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday']);

  timetableSlots.forEach((slot) => {
    const dayKey = slot.day?.trim();
    if (!dayKey || !validWeekdays.has(dayKey)) return;
    if (!slotsByDay[dayKey]) slotsByDay[dayKey] = [];
    slotsByDay[dayKey].push(slot);
  });

  Object.keys(slotsByDay).forEach((dayKey) => {
    slotsByDay[dayKey].sort(
      (a, b) => parseTimeToMinutes(a.time).start - parseTimeToMinutes(b.time).start
    );
  });

  const activeWeekdays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'].filter(
    (d) => (slotsByDay[d]?.length || 0) > 0
  );

  const weeklyLecturesCount = activeWeekdays.reduce(
    (sum, d) => sum + (slotsByDay[d]?.length || 0),
    0
  );

  if (weeklyLecturesCount === 0 || topics.length === 0) {
    return {
      scheduled: [],
      skippedHolidays: [],
      skippedOccupiedCount: 0,
      weeklyLecturesCount,
      activeWeekdays,
    };
  }

  // Track already-booked (date|timeSlot) slots for this faculty so we don't double-book
  const occupiedKeys = new Set<string>();
  if (skipOccupiedSlots) {
    existingPlans.forEach((p) => {
      if (p.date && p.timeSlot) {
        occupiedKeys.add(`${p.date}|${p.timeSlot.trim().toLowerCase()}`);
      }
    });
  }

  const scheduled: ScheduledSyllabusLecture[] = [];
  const skippedHolidays: SkippedDateNotice[] = [];
  let skippedOccupiedCount = 0;

  const cursor = new Date(`${startDateIso}T00:00:00`);
  if (Number.isNaN(cursor.getTime())) {
    return {
      scheduled: [],
      skippedHolidays: [],
      skippedOccupiedCount: 0,
      weeklyLecturesCount,
      activeWeekdays,
    };
  }

  let topicIdx = 0;
  let safetyDays = 0;
  const MAX_DAYS_SCAN = 730; // Up to 2 academic years safety bound

  while (topicIdx < topics.length && safetyDays < MAX_DAYS_SCAN) {
    const iso = formatIsoDateLocal(cursor);
    const dow = cursor.getDay();
    const weekday = WEEKDAY_NAMES[dow];

    // 1. Strictly skip Saturday (6) and Sunday (0)
    if (dow !== 0 && dow !== 6) {
      const daySlots = slotsByDay[weekday] || [];
      // 2. Only consider dates that actually have timetable lectures assigned
      if (daySlots.length > 0) {
        // 3. Strictly skip Government Holidays & custom campus holidays
        const holidayName = getGovernmentHolidayName(iso, customHolidays);
        if (holidayName) {
          skippedHolidays.push({
            date: iso,
            weekday,
            reason: holidayName,
            type: 'holiday',
          });
        } else {
          // 4. Assign up to `daySlots.length` topics for this date (matching exact number of lectures in timetable)
          for (const slot of daySlots) {
            if (topicIdx >= topics.length) break;
            const slotKey = `${iso}|${slot.time.trim().toLowerCase()}`;
            if (skipOccupiedSlots && occupiedKeys.has(slotKey)) {
              skippedOccupiedCount++;
              continue;
            }
            const topic = topics[topicIdx];
            const meta = inferSlotProgramAndSemester(slot);
            scheduled.push({
              unit: topic.unit,
              topicName: topic.topicName,
              date: iso,
              weekday,
              timeSlot: slot.time,
              room: slot.room,
              courseCode: courseCode || slot.courseCode,
              courseTitle: subjectName || slot.courseTitle,
              program: program || meta.program,
              semester: semester || meta.semester,
            });
            occupiedKeys.add(slotKey);
            topicIdx++;
          }
        }
      }
    }

    cursor.setDate(cursor.getDate() + 1);
    safetyDays++;
  }

  return {
    scheduled,
    skippedHolidays,
    skippedOccupiedCount,
    weeklyLecturesCount,
    activeWeekdays,
  };
}

/**
 * Validates whether a manually selected date in Lecture Plan is permitted:
 * - Never Saturday or Sunday
 * - Never a Government Holiday
 * - If the faculty has assigned timetable slots, must be a weekday with an assigned lecture
 */
export function validateManualLectureDate(
  isoDate: string,
  facultySlots: TimetableSlot[],
  customHolidays: Record<string, string> = {}
): { valid: boolean; reason?: string } {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) {
    return { valid: false, reason: 'Please select a valid date.' };
  }

  const { isWeekend, dayName } = isWeekendIso(isoDate);
  if (isWeekend) {
    return {
      valid: false,
      reason: `Lectures cannot be assigned on ${dayName}s (weekends are off).`,
    };
  }

  const holiday = getGovernmentHolidayName(isoDate, customHolidays);
  if (holiday) {
    return {
      valid: false,
      reason: `Lectures cannot be assigned on a Government Holiday (${holiday}).`,
    };
  }

  // If the faculty has timetable slots assigned, enforce that this weekday has at least one lecture assigned
  const teachingSlots = facultySlots.filter((s) => s.type !== 'Break');
  if (teachingSlots.length > 0) {
    const hasSlotOnDay = teachingSlots.some(
      (s) => s.day?.trim().toLowerCase() === dayName.toLowerCase()
    );
    if (!hasSlotOnDay) {
      const assignedDays = Array.from(
        new Set(teachingSlots.map((s) => s.day))
      ).join(', ');
      return {
        valid: false,
        reason: `No lecture is assigned in your timetable on ${dayName}s. Your assigned teaching days are: ${assignedDays}.`,
      };
    }
  }

  return { valid: true };
}

export function getNextValidTeachingDateIso(
  fromIso: string,
  facultySlots: TimetableSlot[],
  customHolidays: Record<string, string> = {}
): string {
  const cursor = new Date(`${fromIso}T00:00:00`);
  if (Number.isNaN(cursor.getTime())) return fromIso;

  for (let i = 0; i < 60; i++) {
    const iso = formatIsoDateLocal(cursor);
    if (validateManualLectureDate(iso, facultySlots, customHolidays).valid) {
      return iso;
    }
    cursor.setDate(cursor.getDate() + 1);
  }
  return fromIso;
}
