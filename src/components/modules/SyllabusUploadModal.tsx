import React, { useState, useMemo, useRef } from 'react';
import {
  Upload,
  FileText,
  Sparkles,
  X,
  Calendar,
  Clock,
  AlertTriangle,
  CheckCircle2,
  Trash2,
  BookOpen,
  GraduationCap,
  CalendarOff,
  Loader2,
  Plus,
  FileSpreadsheet,
} from 'lucide-react';
import { LecturePlanItem, TimetableSlot } from '../../types';
import { RightSideModal } from '../common/RightSideModal';
import {
  TIMETABLE_PROGRAMS,
  TIMETABLE_SEMESTERS,
  getSubjectsForProgramSemester,
  inferSlotProgramAndSemester,
} from '../timetable/TimetableTypes';
import {
  DetectedSyllabusTopic,
  getMatchingTimetableSlotsForSyllabus,
  scheduleSyllabusTopics,
  getUpcomingGovernmentHolidays,
  formatIsoDateLocal,
} from '../../utils/syllabusScheduler';
import { cn } from '../../lib/utils';

interface SyllabusUploadModalProps {
  isOpen: boolean;
  onClose: () => void;
  facultyTimetableSlots: TimetableSlot[];
  existingFacultyPlans: LecturePlanItem[];
  defaultProgram?: string;
  defaultSemester?: number;
  defaultSubject?: string;
  facultyName: string;
  facultyEmail?: string;
  facultyUid?: string;
  department?: string;
  onCommitScheduledLectures: (
    items: Array<Omit<LecturePlanItem, 'id' | 'createdAt'>>
  ) => Promise<number>;
}

const SAMPLE_CSV_SYLLABUS = `Unit, Topics
Unit 1: Foundations & Neural Networks, Introduction to Deep Learning, Perceptron & Activation Functions, Feedforward Neural Networks, Backpropagation Algorithm, Gradient Descent & Optimizers
Unit 2: Convolutional Neural Networks, Convolution & Pooling Operations, CNN Architectures (LeNet, AlexNet, VGG), ResNet & Skip Connections, Transfer Learning & Fine-Tuning
Unit 3: Sequence Modeling & Attention, Recurrent Neural Networks (RNN), LSTM & GRU Networks, Attention Mechanism, Transformer Architecture
Unit 4: Generative Models & Deployment, Autoencoders & Variational Autoencoders, Generative Adversarial Networks (GANs), Model Quantization & Pruning, Production Deployment & MLOps`;

const formatReadableDate = (iso: string): string => {
  if (!iso) return '';
  const d = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
};

export const SyllabusUploadModal: React.FC<SyllabusUploadModalProps> = ({
  isOpen,
  onClose,
  facultyTimetableSlots,
  existingFacultyPlans,
  defaultProgram,
  defaultSemester,
  defaultSubject,
  facultyName,
  facultyEmail,
  facultyUid,
  department,
  onCommitScheduledLectures,
}) => {
  // Infer best initial Course / Semester / Subject from faculty's actual timetable if not passed
  const firstSlotMeta = useMemo(() => {
    const first = facultyTimetableSlots.find((s) => s.type !== 'Break');
    if (!first) return { program: 'B.Tech CSE', semester: 6, subject: '' };
    const inferred = inferSlotProgramAndSemester(first);
    return {
      program: inferred.program,
      semester: inferred.semester,
      subject: first.courseTitle || '',
    };
  }, [facultyTimetableSlots]);

  const todayIso = useMemo(() => formatIsoDateLocal(new Date()), []);

  const [program, setProgram] = useState<string>(defaultProgram || firstSlotMeta.program);
  const [semester, setSemester] = useState<number>(defaultSemester || firstSlotMeta.semester);
  const [subjectName, setSubjectName] = useState<string>(defaultSubject || firstSlotMeta.subject);
  const [startDate, setStartDate] = useState<string>(todayIso);
  const [skipOccupiedSlots, setSkipOccupiedSlots] = useState<boolean>(true);

  // Uploaded file / syllabus text state
  const [uploadedFileName, setUploadedFileName] = useState<string>('');
  const [uploadedFileBase64, setUploadedFileBase64] = useState<string>('');
  const [uploadedFileMime, setUploadedFileMime] = useState<string>('');
  const [syllabusText, setSyllabusText] = useState<string>('');

  // Optional custom holiday dates
  const [customHolidayDate, setCustomHolidayDate] = useState<string>('');
  const [customHolidayLabel, setCustomHolidayLabel] = useState<string>('');
  const [customHolidays, setCustomHolidays] = useState<Record<string, string>>({});
  const [showHolidayList, setShowHolidayList] = useState<boolean>(false);

  // AI Extraction state
  const [isAnalyzing, setIsAnalyzing] = useState<boolean>(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [detectedTopics, setDetectedTopics] = useState<DetectedSyllabusTopic[]>([]);
  const [isCommitting, setIsCommitting] = useState<boolean>(false);

  const fileInputRef = useRef<HTMLInputElement>(null);

  // Available subjects for selected Course & Semester (catalog + faculty timetable subjects)
  const subjectOptions = useMemo(() => {
    const catalog = getSubjectsForProgramSemester(semester, program);
    const map = new Map<string, { code: string; name: string }>();
    catalog.forEach((s) => map.set(s.name.toLowerCase(), { code: s.code, name: s.name }));
    facultyTimetableSlots.forEach((slot) => {
      if (slot.type === 'Break' || !slot.courseTitle) return;
      const meta = inferSlotProgramAndSemester(slot);
      if (meta.semester === semester && meta.program.toLowerCase() === program.toLowerCase()) {
        const key = slot.courseTitle.trim().toLowerCase();
        if (!map.has(key)) {
          map.set(key, { code: slot.courseCode || '', name: slot.courseTitle.trim() });
        }
      }
    });
    return Array.from(map.values());
  }, [semester, program, facultyTimetableSlots]);

  const selectedSubjectMeta = useMemo(
    () => subjectOptions.find((s) => s.name.toLowerCase() === subjectName.trim().toLowerCase()),
    [subjectOptions, subjectName]
  );

  // Match faculty's timetable slots for this Course / Semester / Subject
  const timetableMatch = useMemo(
    () =>
      getMatchingTimetableSlotsForSyllabus(facultyTimetableSlots, {
        program,
        semester,
        subjectName,
        courseCode: selectedSubjectMeta?.code,
      }),
    [facultyTimetableSlots, program, semester, subjectName, selectedSubjectMeta]
  );

  // Live auto-scheduled preview whenever topics, start date, timetable, or holidays change
  const scheduleResult = useMemo(
    () =>
      scheduleSyllabusTopics({
        topics: detectedTopics,
        timetableSlots: timetableMatch.slots,
        startDateIso: startDate,
        existingPlans: existingFacultyPlans,
        skipOccupiedSlots,
        customHolidays,
        program,
        semester,
        subjectName: subjectName || undefined,
        courseCode: selectedSubjectMeta?.code || undefined,
      }),
    [
      detectedTopics,
      timetableMatch.slots,
      startDate,
      existingFacultyPlans,
      skipOccupiedSlots,
      customHolidays,
      program,
      semester,
      subjectName,
      selectedSubjectMeta,
    ]
  );

  const upcomingGovHolidays = useMemo(
    () => getUpcomingGovernmentHolidays(startDate || todayIso, 12, customHolidays),
    [startDate, todayIso, customHolidays]
  );

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setAiError(null);
    setUploadedFileName(file.name);

    const ext = file.name.split('.').pop()?.toLowerCase() || '';
    const isTextLike =
      ['txt', 'csv', 'md', 'tsv', 'json'].includes(ext) ||
      file.type.startsWith('text/') ||
      file.type === 'application/csv' ||
      file.type === 'application/vnd.ms-excel';

    if (isTextLike) {
      const reader = new FileReader();
      reader.onload = () => {
        const text = typeof reader.result === 'string' ? reader.result : '';
        setSyllabusText(text);
        setUploadedFileBase64('');
        setUploadedFileMime('');
      };
      reader.onerror = () => {
        setAiError('Could not read the selected syllabus file.');
      };
      reader.readAsText(file);
    } else if (file.type === 'application/pdf' || file.type.startsWith('image/')) {
      const reader = new FileReader();
      reader.onload = () => {
        const result = typeof reader.result === 'string' ? reader.result : '';
        const base64 = result.includes(',') ? result.split(',')[1] : result;
        setUploadedFileBase64(base64);
        setUploadedFileMime(file.type || 'application/pdf');
      };
      reader.onerror = () => {
        setAiError('Could not read the selected PDF or image syllabus file.');
      };
      reader.readAsDataURL(file);
    } else {
      setAiError(
        'Please upload a CSV, TXT, MD, PDF, or image syllabus file (or paste comma-separated syllabus topics below).'
      );
    }
  };

  const handleAnalyzeWithAI = async () => {
    if (!syllabusText.trim() && !uploadedFileBase64) {
      setAiError('Please upload a syllabus file or paste comma-separated syllabus units & topics first.');
      return;
    }

    setAiError(null);
    setIsAnalyzing(true);

    try {
      const response = await fetch('/api/syllabus/parse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          syllabusText: syllabusText.trim() || undefined,
          fileBase64: uploadedFileBase64 || undefined,
          mimeType: uploadedFileMime || undefined,
          fileName: uploadedFileName || 'syllabus.csv',
          courseProgram: program,
          semester,
          subjectName,
          weeklyLectureCount: timetableMatch.slots.length,
        }),
      });

      const data = (await response.json()) as {
        topics?: DetectedSyllabusTopic[];
        detectedSubject?: string;
        error?: string;
      };

      if (!response.ok) {
        setAiError(data.error || 'AI syllabus analysis failed. Please try again.');
        return;
      }

      const topics = Array.isArray(data.topics) ? data.topics : [];
      if (topics.length === 0) {
        setAiError('No lecture topics were detected. Ensure the syllabus contains units and comma-separated topics.');
        return;
      }

      setDetectedTopics(topics);
      if (!subjectName && data.detectedSubject) {
        setSubjectName(data.detectedSubject);
      }
    } catch {
      setAiError('Unable to reach the AI syllabus parser service. Please verify your connection and retry.');
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleAddCustomHoliday = () => {
    if (!customHolidayDate) return;
    setCustomHolidays((prev) => ({
      ...prev,
      [customHolidayDate]: customHolidayLabel.trim() || 'Institutional Holiday',
    }));
    setCustomHolidayDate('');
    setCustomHolidayLabel('');
  };

  const handleRemoveTopic = (idx: number) => {
    setDetectedTopics((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleUpdateTopicField = (
    idx: number,
    field: 'unit' | 'topicName',
    value: string
  ) => {
    setDetectedTopics((prev) =>
      prev.map((item, i) => (i === idx ? { ...item, [field]: value } : item))
    );
  };

  const handleCommitAll = async () => {
    if (scheduleResult.scheduled.length === 0) return;
    setIsCommitting(true);
    setAiError(null);
    try {
      const payload: Array<Omit<LecturePlanItem, 'id' | 'createdAt'>> =
        scheduleResult.scheduled.map((item) => ({
          date: item.date,
          timeSlot: item.timeSlot,
          topicName: item.topicName,
          unit: item.unit,
          program: item.program || program,
          courseCode: item.courseCode || selectedSubjectMeta?.code || undefined,
          courseTitle: item.courseTitle || subjectName || undefined,
          semester: item.semester || semester,
          department: department || 'Computer Science & Engineering',
          status: 'pending',
          facultyUid: facultyUid || undefined,
          facultyName,
          facultyEmail,
        }));

      const count = await onCommitScheduledLectures(payload);
      if (count > 0) {
        setDetectedTopics([]);
        setUploadedFileName('');
        setUploadedFileBase64('');
        setUploadedFileMime('');
        setSyllabusText('');
        onClose();
      }
    } catch {
      setAiError('Could not save generated lecture plan entries. Please try again.');
    } finally {
      setIsCommitting(false);
    }
  };

  if (!isOpen) return null;

  return (
    <RightSideModal
      isOpen={isOpen}
      onClose={onClose}
      maxWidthClass="max-w-4xl"
      panelClassName="bg-white dark:bg-[#232832] rounded-3xl border border-slate-200 dark:border-[#4b5262] shadow-2xl p-5 sm:p-7 space-y-5 text-slate-900 dark:text-white"
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-3 pb-3.5 border-b border-slate-200 dark:border-[#373e4b]">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-brand text-white flex items-center justify-center shadow-sm shrink-0">
            <Sparkles className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-lg font-black tracking-tight text-slate-950 dark:text-white">
              AI Syllabus Upload &amp; Auto-Schedule
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-300 mt-0.5">
              Upload a CSV, TXT, or PDF syllabus with units &amp; comma-separated topics. Dates auto-map to your timetable, skipping weekends &amp; government holidays.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-2 rounded-xl text-slate-400 hover:text-slate-800 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-[#323846] cursor-pointer"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Step 1: Course, Semester, Subject & Start Date */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div>
          <label className="block text-[11px] font-extrabold uppercase tracking-wider text-slate-600 dark:text-slate-300 mb-1 flex items-center gap-1">
            <GraduationCap className="w-3.5 h-3.5 text-brand" />
            <span>Course / Program</span>
          </label>
          <select
            value={program}
            onChange={(e) => {
              setProgram(e.target.value);
              setSubjectName('');
            }}
            className="w-full py-2.5 px-3 text-xs font-bold bg-slate-50 dark:bg-[#1a1f28] border border-slate-200 dark:border-[#4b5262] rounded-xl text-slate-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-brand"
          >
            {TIMETABLE_PROGRAMS.map((prog) => (
              <option key={prog} value={prog}>
                {prog}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-[11px] font-extrabold uppercase tracking-wider text-slate-600 dark:text-slate-300 mb-1 flex items-center gap-1">
            <BookOpen className="w-3.5 h-3.5 text-brand" />
            <span>Semester</span>
          </label>
          <select
            value={semester}
            onChange={(e) => {
              setSemester(Number(e.target.value));
              setSubjectName('');
            }}
            className="w-full py-2.5 px-3 text-xs font-bold bg-slate-50 dark:bg-[#1a1f28] border border-slate-200 dark:border-[#4b5262] rounded-xl text-slate-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-brand"
          >
            {TIMETABLE_SEMESTERS.map((sem) => (
              <option key={sem} value={sem}>
                Semester {sem}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-[11px] font-extrabold uppercase tracking-wider text-slate-600 dark:text-slate-300 mb-1">
            Subject
          </label>
          <select
            value={subjectName}
            onChange={(e) => setSubjectName(e.target.value)}
            className="w-full py-2.5 px-3 text-xs font-bold bg-slate-50 dark:bg-[#1a1f28] border border-slate-200 dark:border-[#4b5262] rounded-xl text-slate-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-brand"
          >
            <option value="">All / Match Timetable Subject</option>
            {subjectOptions.map((sub) => (
              <option key={`${sub.code}-${sub.name}`} value={sub.name}>
                {sub.code ? `${sub.code} — ${sub.name}` : sub.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-[11px] font-extrabold uppercase tracking-wider text-slate-600 dark:text-slate-300 mb-1 flex items-center gap-1">
            <Calendar className="w-3.5 h-3.5 text-brand" />
            <span>Start Scheduling From</span>
          </label>
          <input
            type="date"
            min={todayIso}
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            className="w-full py-2 px-3 text-xs font-bold bg-slate-50 dark:bg-[#1a1f28] border border-slate-200 dark:border-[#4b5262] rounded-xl text-slate-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-brand"
          />
        </div>
      </div>

      {/* Timetable Slot Detection Banner */}
      {timetableMatch.slots.length > 0 ? (
        <div className="p-3.5 rounded-2xl bg-emerald-50/90 dark:bg-emerald-950/35 border border-emerald-300/80 dark:border-emerald-700/60 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-extrabold text-emerald-900 dark:text-emerald-200">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span>
                Detected {timetableMatch.slots.length} assigned timetable{' '}
                {timetableMatch.slots.length === 1 ? 'lecture' : 'lectures'}/week
                {timetableMatch.matchLevel === 'subject'
                  ? ` for ${subjectName}`
                  : timetableMatch.matchLevel === 'course-semester'
                  ? ` for ${program} · Sem ${semester}`
                  : ' across your teaching timetable'}
              </span>
            </div>
            <label className="inline-flex items-center gap-1.5 text-[11px] font-bold text-emerald-900 dark:text-emerald-200 cursor-pointer">
              <input
                type="checkbox"
                checked={skipOccupiedSlots}
                onChange={(e) => setSkipOccupiedSlots(e.target.checked)}
                className="w-3.5 h-3.5 accent-brand cursor-pointer"
              />
              <span>Skip already planned slots</span>
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {timetableMatch.slots.map((slot) => (
              <span
                key={slot.id}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/90 dark:bg-[#1a1f28] border border-emerald-200 dark:border-emerald-800/70 text-[11px] font-bold text-slate-800 dark:text-slate-100"
              >
                <span className="font-black text-emerald-700 dark:text-emerald-300">
                  {slot.day.slice(0, 3)}
                </span>
                <span className="font-mono text-[10px]">{slot.time}</span>
                {slot.courseCode && (
                  <span className="text-[10px] text-slate-500 dark:text-slate-400">
                    ({slot.courseCode})
                  </span>
                )}
              </span>
            ))}
          </div>
        </div>
      ) : (
        <div className="p-3.5 rounded-2xl bg-rose-50 dark:bg-rose-950/45 border border-rose-300 dark:border-rose-700 flex items-start gap-2.5 text-xs text-rose-900 dark:text-rose-100">
          <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
          <div>
            <p className="font-extrabold">No Timetable Lectures Assigned Yet</p>
            <p className="text-[11px] text-rose-700 dark:text-rose-200 mt-0.5 leading-relaxed">
              Topics can only be assigned on dates where you have a lecture in your timetable (never on Saturdays, Sundays, Government Holidays, or free weekdays). Ask Admin to assign your weekly periods in Timetable first.
            </p>
          </div>
        </div>
      )}

      {/* Step 2: Upload Syllabus File or Paste Comma-Separated Content */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="text-xs font-extrabold uppercase tracking-wider text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
            <FileSpreadsheet className="w-4 h-4 text-brand" />
            <span>Upload Syllabus File (CSV, TXT, MD, PDF, or Image)</span>
          </label>
          <button
            type="button"
            onClick={() => {
              setSyllabusText(SAMPLE_CSV_SYLLABUS);
              setUploadedFileName('sample_syllabus.csv');
              setUploadedFileBase64('');
              setUploadedFileMime('');
              setAiError(null);
            }}
            className="text-[11px] font-extrabold text-brand hover:underline cursor-pointer"
          >
            Load Sample CSV Syllabus
          </button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
          {/* File Drop / Picker */}
          <div
            onClick={() => fileInputRef.current?.click()}
            className="lg:col-span-5 rounded-2xl border-2 border-dashed border-slate-300 dark:border-[#4b5262] hover:border-brand dark:hover:border-brand bg-slate-50/70 dark:bg-[#1a1f28] p-4 flex flex-col items-center justify-center text-center gap-2 cursor-pointer transition-colors"
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,.txt,.md,.tsv,.pdf,image/*"
              onChange={handleFileChange}
              className="hidden"
            />
            <div className="w-10 h-10 rounded-xl bg-brand/10 text-brand flex items-center justify-center">
              <Upload className="w-5 h-5" />
            </div>
            <div>
              <p className="text-xs font-extrabold text-slate-900 dark:text-white">
                {uploadedFileName ? uploadedFileName : 'Click to Upload Syllabus File'}
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Supports CSV / TXT / PDF with Units &amp; comma-separated topics
              </p>
            </div>
            {uploadedFileBase64 && (
              <span className="px-2.5 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 text-[10px] font-extrabold">
                Binary file ready for AI extraction
              </span>
            )}
          </div>

          {/* Editable Syllabus Text Preview / Paste Area */}
          <div className="lg:col-span-7 flex flex-col">
            <textarea
              rows={5}
              value={syllabusText}
              onChange={(e) => {
                setSyllabusText(e.target.value);
                setAiError(null);
              }}
              placeholder={`Paste or review syllabus content (comma-separated topics per unit)...\nExample:\nUnit 1: Introduction, Supervised Learning, Linear Regression, Logistic Regression\nUnit 2: Decision Trees, Random Forests, Support Vector Machines`}
              className="w-full flex-1 p-3 text-xs font-mono bg-slate-50 dark:bg-[#1a1f28] border border-slate-200 dark:border-[#4b5262] rounded-2xl text-slate-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-brand resize-y"
            />
          </div>
        </div>

        {/* Holidays Protection Row + Analyze CTA */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <button
            type="button"
            onClick={() => setShowHolidayList((prev) => !prev)}
            className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-600 dark:text-slate-300 hover:text-brand cursor-pointer"
          >
            <CalendarOff className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
            <span>
              Weekends (Sat/Sun) &amp; Government Holidays Auto-Excluded ({upcomingGovHolidays.length} upcoming)
            </span>
          </button>

          <button
            type="button"
            disabled={isAnalyzing || (!syllabusText.trim() && !uploadedFileBase64)}
            onClick={handleAnalyzeWithAI}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-brand hover:bg-brand-hover disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-black shadow-sm cursor-pointer transition-all"
          >
            {isAnalyzing ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Detecting Topics with AI...</span>
              </>
            ) : (
              <>
                <Sparkles className="w-4 h-4" />
                <span>Detect Topics &amp; Generate Dates</span>
              </>
            )}
          </button>
        </div>

        {/* Collapsible Government Holidays & Custom Holiday Manager */}
        {showHolidayList && (
          <div className="p-3.5 rounded-2xl bg-amber-50/75 dark:bg-amber-950/25 border border-amber-200 dark:border-amber-800/60 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-extrabold uppercase tracking-wider text-amber-900 dark:text-amber-200">
                Excluded Government &amp; Campus Holidays
              </span>
              <div className="flex items-center gap-1.5 flex-wrap">
                <input
                  type="date"
                  value={customHolidayDate}
                  onChange={(e) => setCustomHolidayDate(e.target.value)}
                  className="px-2 py-1 text-[11px] font-bold rounded-lg bg-white dark:bg-[#1a1f28] border border-amber-300 dark:border-amber-700"
                />
                <input
                  type="text"
                  value={customHolidayLabel}
                  onChange={(e) => setCustomHolidayLabel(e.target.value)}
                  placeholder="Holiday name..."
                  className="px-2 py-1 text-[11px] font-semibold rounded-lg bg-white dark:bg-[#1a1f28] border border-amber-300 dark:border-amber-700 w-36"
                />
                <button
                  type="button"
                  onClick={handleAddCustomHoliday}
                  disabled={!customHolidayDate}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 disabled:opacity-45 text-white text-[11px] font-bold cursor-pointer"
                >
                  <Plus className="w-3 h-3" />
                  <span>Add Holiday</span>
                </button>
              </div>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {upcomingGovHolidays.map((h) => (
                <span
                  key={h.date}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white/90 dark:bg-[#1a1f28] border border-amber-200 dark:border-amber-800 text-[10px] font-bold text-amber-950 dark:text-amber-100"
                >
                  <span className="font-mono">{formatReadableDate(h.date)}</span>
                  <span>· {h.name}</span>
                </span>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Error Alert */}
      {aiError && (
        <div className="p-3.5 rounded-2xl bg-rose-50 dark:bg-rose-950/45 border border-rose-300 dark:border-rose-700 flex items-start gap-2 text-xs font-bold text-rose-900 dark:text-rose-100">
          <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
          <span>{aiError}</span>
        </div>
      )}

      {/* Step 3: Auto-Scheduled Preview Table (Topic Name BEFORE Date of Lecture) */}
      {detectedTopics.length > 0 && (
        <div className="space-y-3 pt-2 border-t border-slate-200 dark:border-[#373e4b]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-sm font-black text-slate-950 dark:text-white flex items-center gap-2">
                <FileText className="w-4 h-4 text-brand" />
                <span>
                  AI-Detected Topics &amp; Auto-Generated Schedule ({scheduleResult.scheduled.length} of{' '}
                  {detectedTopics.length} scheduled)
                </span>
              </h4>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Dates are mapped exclusively to your assigned timetable weekdays ({scheduleResult.activeWeekdays.join(', ') || 'None'}).
                {scheduleResult.skippedOccupiedCount > 0 &&
                  ` Skipped ${scheduleResult.skippedOccupiedCount} already-planned slot(s).`}
              </p>
            </div>
          </div>

          {/* Skipped Government Holidays Notice */}
          {scheduleResult.skippedHolidays.length > 0 && (
            <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-800/60 text-[11px] font-bold text-amber-950 dark:text-amber-100 flex flex-wrap items-center gap-1.5">
              <CalendarOff className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
              <span>Skipped Government Holidays:</span>
              {scheduleResult.skippedHolidays.map((h) => (
                <span
                  key={`${h.date}-${h.reason}`}
                  className="px-2 py-0.5 rounded-md bg-white/90 dark:bg-[#1a1f28] border border-amber-300/70 dark:border-amber-700/60 font-mono text-[10px]"
                >
                  {formatReadableDate(h.date)} ({h.reason})
                </span>
              ))}
            </div>
          )}

          <div className="overflow-x-auto max-h-80 overflow-y-auto rounded-2xl border border-slate-200 dark:border-[#4b5262]">
            <table className="w-full border-collapse text-left text-xs">
              <thead className="sticky top-0 z-10 bg-slate-100 dark:bg-[#1a1f28] text-slate-700 dark:text-slate-200 border-b border-slate-200 dark:border-[#4b5262]">
                <tr>
                  <th className="w-12 px-3 py-2.5 text-center font-extrabold uppercase">#</th>
                  <th className="w-40 px-3 py-2.5 font-extrabold uppercase">Unit</th>
                  <th className="min-w-[220px] px-3 py-2.5 font-extrabold uppercase">
                    Name of Lecture
                  </th>
                  <th className="w-48 px-3 py-2.5 font-extrabold uppercase">
                    Auto Date &amp; Slot
                  </th>
                  <th className="w-10 px-2 py-2.5 text-center font-extrabold uppercase" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-[#373e4b] bg-white dark:bg-[#232832]">
                {detectedTopics.map((topic, idx) => {
                  const assigned = scheduleResult.scheduled[idx];
                  return (
                    <tr
                      key={`ai-topic-${idx}`}
                      className="hover:bg-slate-50/70 dark:hover:bg-[#2a313d]"
                    >
                      <td className="px-3 py-2 text-center font-extrabold text-slate-500">
                        {idx + 1}.
                      </td>
                      <td className="px-3 py-2">
                        <input
                          type="text"
                          value={topic.unit}
                          onChange={(e) => handleUpdateTopicField(idx, 'unit', e.target.value)}
                          className="w-full px-2 py-1 rounded-lg bg-slate-50 dark:bg-[#1a1f28] border border-slate-200 dark:border-[#3e4656] text-[11px] font-bold text-brand dark:text-[#a3f7bf]"
                        />
                      </td>
                      <td className="px-3 py-2">
                        <input
                          type="text"
                          value={topic.topicName}
                          onChange={(e) =>
                            handleUpdateTopicField(idx, 'topicName', e.target.value)
                          }
                          className="w-full px-2 py-1 rounded-lg bg-slate-50 dark:bg-[#1a1f28] border border-slate-200 dark:border-[#3e4656] text-xs font-extrabold text-slate-900 dark:text-white"
                        />
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        {assigned ? (
                          <div className="space-y-0.5">
                            <p className="font-extrabold text-slate-900 dark:text-white">
                              {formatReadableDate(assigned.date)}{' '}
                              <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400">
                                ({assigned.weekday.slice(0, 3)})
                              </span>
                            </p>
                            <p className="inline-flex items-center gap-1 text-[10px] font-mono font-bold text-brand dark:text-[#a3f7bf]">
                              <Clock className="w-2.5 h-2.5" />
                              {assigned.timeSlot}
                            </p>
                          </div>
                        ) : (
                          <span className="text-[11px] font-bold text-rose-600 dark:text-rose-400">
                            No timetable slot
                          </span>
                        )}
                      </td>
                      <td className="px-2 py-2 text-center">
                        <button
                          type="button"
                          onClick={() => handleRemoveTopic(idx)}
                          title="Remove topic"
                          className="p-1 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Footer Actions */}
      <div className="pt-3 border-t border-slate-200 dark:border-[#373e4b] flex flex-wrap items-center justify-between gap-2">
        <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
          Course: <strong className="text-slate-800 dark:text-white">{program}</strong> · Semester{' '}
          <strong className="text-slate-800 dark:text-white">{semester}</strong>
          {subjectName ? ` · ${subjectName}` : ''}
        </span>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl border border-slate-200 dark:border-[#4b5262] text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#323846] cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={isCommitting || scheduleResult.scheduled.length === 0}
            onClick={handleCommitAll}
            className={cn(
              'inline-flex items-center gap-1.5 px-5 py-2 rounded-xl text-xs font-black text-white shadow-sm transition-all cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed',
              'bg-emerald-600 hover:bg-emerald-700'
            )}
          >
            {isCommitting ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Assigning to Lecture Plan...</span>
              </>
            ) : (
              <>
                <CheckCircle2 className="w-4 h-4" />
                <span>
                  Assign {scheduleResult.scheduled.length} Lecture
                  {scheduleResult.scheduled.length === 1 ? '' : 's'} to Plan
                </span>
              </>
            )}
          </button>
        </div>
      </div>
    </RightSideModal>
  );
};
