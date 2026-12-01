import React, { useState, useEffect } from 'react';
import {
  CalendarCheck2,
  Users,
  GraduationCap,
  Award,
  ShieldCheck,
  BookOpen,
  Calendar as CalendarIcon,
  Plus,
  Crown,
  Activity,
} from 'lucide-react';
import { useERP } from '../../context/ERPContext';
import { cn } from '../../lib/utils';
import { FacultyAttendanceRegister } from './attendance/FacultyAttendanceRegister';
import { StudentAttendanceDashboard } from './attendance/StudentAttendanceDashboard';
import { AttendanceAuditHistory } from './attendance/AttendanceAuditHistory';
import { StudentMonthlyAttendanceVisualizer } from './attendance/StudentMonthlyAttendanceVisualizer';
import { AdminAttendanceRegister } from './attendance/AdminAttendanceRegister';
import { DirectorFacultyActivityMonitor } from './attendance/DirectorFacultyActivityMonitor';
import { FacultyAttendanceRecord } from '../../types';
import { AnimatedSegmentedToggle } from '../ui/AnimatedSegmentedToggle';
import { ConfettiButton } from '../ui/ConfettiButton';
import { RightSideModal } from '../common/RightSideModal';

export const AttendanceModule: React.FC = () => {
  const { role, currentUser, addFacultyAttendanceRecord } = useERP();
  const isDirector = role === 'Director';
  const isFacultyOrDirector = role === 'Faculty' || role === 'Director';

  // Active Tab:
  // Faculty & Director default to 'register' (can also deep-link Director to 'monitor')
  // Student defaults to 'dashboard'
  const [activeTab, setActiveTab] = useState<'register' | 'monitor' | 'dashboard' | 'monthly' | 'history'>(() => {
    if (role === 'Director' && typeof window !== 'undefined') {
      const requested = sessionStorage.getItem('omnicampus_director_attendance_tab');
      if (requested === 'monitor') {
        sessionStorage.removeItem('omnicampus_director_attendance_tab');
        return 'monitor';
      }
    }
    return role === 'Student' ? 'dashboard' : 'register';
  });

  useEffect(() => {
    if (role === 'Director' && typeof window !== 'undefined') {
      const requested = sessionStorage.getItem('omnicampus_director_attendance_tab');
      if (requested === 'monitor') {
        sessionStorage.removeItem('omnicampus_director_attendance_tab');
        setActiveTab('monitor');
      }
    }
  }, [role]);

  // Faculty Duty Check-In Modal State
  const [isFacultyDutyModalOpen, setIsFacultyDutyModalOpen] = useState(false);
  const [facultyDutyForm, setFacultyDutyForm] = useState({
    facultyName: currentUser?.name || 'Dr. Marcus Vance',
    employeeId: currentUser?.employeeId || 'EMP-FAC-084',
    department: currentUser?.department || 'Computer Science & AI',
    designation: 'Professor',
    date: new Date().toISOString().split('T')[0],
    status: 'Present' as FacultyAttendanceRecord['status'],
    checkInTime: '08:30 AM',
    assignedLecture: 'CS-301: Distributed Systems',
    lectureRoom: 'Turing Hall 301',
    leaveReason: '',
  });

  const handleFacultyDutySubmit = (e: React.FormEvent) => {
    e.preventDefault();
    addFacultyAttendanceRecord({
      id: `fac-att-${Date.now()}`,
      facultyId: currentUser?.id || 'fac-01',
      facultyName: facultyDutyForm.facultyName,
      employeeId: facultyDutyForm.employeeId,
      department: facultyDutyForm.department,
      designation: facultyDutyForm.designation,
      date: facultyDutyForm.date,
      status: facultyDutyForm.status,
      checkInTime: facultyDutyForm.checkInTime,
      assignedLecture: facultyDutyForm.assignedLecture,
      lectureRoom: facultyDutyForm.lectureRoom,
      leaveReason: facultyDutyForm.leaveReason,
    });
    setIsFacultyDutyModalOpen(false);
  };

  return (
    <div className="space-y-4">
      {/* 1. TOP HEADER: TITLE & ROLE BADGE (Clutter-free, extra descriptive text removed) */}
      <div className="bg-white dark:bg-[#252b35] rounded-xl p-4 md:p-5 border border-slate-200 dark:border-[#373e4b] shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="p-2 rounded-xl bg-brand-light text-brand border border-brand/20 shrink-0">
              <CalendarCheck2 className="w-5 h-5" />
            </span>
            <div className="min-w-0">
              <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                Campus Attendance Management
              </h2>
            </div>
          </div>
        </div>

        {/* Right side: Role badge & Quick Duty button for faculty */}
        <div className="flex flex-wrap items-center gap-2 max-w-full min-w-0">
          {role === 'Admin' ? (
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-slate-100 dark:bg-[#2c3342] text-slate-800 dark:text-slate-200 border border-slate-300 dark:border-[#373e4b]">
              <ShieldCheck className="w-4 h-4 text-slate-600 dark:text-slate-300 shrink-0" />
              <span>Admin: Read-Only Audit</span>
            </span>
          ) : isFacultyOrDirector ? (
            <div className="flex flex-wrap items-center gap-2 max-w-full">
              <span
                className={cn(
                  'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold border',
                  isDirector
                    ? 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-200 border-amber-200 dark:border-amber-800'
                    : 'bg-purple-50 dark:bg-purple-950/50 text-purple-800 dark:text-purple-200 border-purple-200 dark:border-purple-800'
                )}
              >
                {isDirector ? (
                  <Crown className="w-4 h-4 text-amber-600 dark:text-amber-300 shrink-0" />
                ) : (
                  <Award className="w-4 h-4 text-purple-600 dark:text-purple-300 shrink-0" />
                )}
                <span>
                  {isDirector ? 'Director: Faculty + Oversight' : 'Faculty: Authorized Marker'}
                </span>
              </span>
              <ConfettiButton
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setIsFacultyDutyModalOpen(true)}
                enableClickCelebration={false}
                className="bg-brand-light text-brand border-brand/20 hover:bg-brand-lighter"
              >
                <Plus className="w-3.5 h-3.5 shrink-0" />
                <span>Log Duty Check-In</span>
              </ConfettiButton>
            </div>
          ) : (
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-brand-light text-brand border border-brand/20">
              <GraduationCap className="w-4 h-4 text-brand shrink-0" />
              <span>Student Portal</span>
            </span>
          )}
        </div>
      </div>

      {/* ADMIN VIEW: ONLY 2 READ-ONLY SECTIONS (FACULTY & STUDENT ATTENDANCE) */}
      {role === 'Admin' ? (
        <AdminAttendanceRegister />
      ) : (
        <>
          {/* 2. NAVIGATION TABS (ANIMATED SEGMENTED TOGGLE) */}
          <div className="border-b border-slate-200 dark:border-[#373e4b] pb-3 flex items-center justify-between flex-wrap gap-2 max-w-full">
            <AnimatedSegmentedToggle
              value={activeTab}
              onChange={(val) => setActiveTab(val as typeof activeTab)}
              layoutId="attendance-nav-pill"
              size="md"
              options={[
                ...(isFacultyOrDirector
                  ? [
                      {
                        value: 'register' as const,
                        label: 'Classroom Register',
                        icon: <BookOpen className="w-3.5 h-3.5" />,
                      },
                    ]
                  : [
                      {
                        value: 'dashboard' as const,
                        label: 'My Attendance Summary',
                        icon: <GraduationCap className="w-3.5 h-3.5" />,
                      },
                    ]),
                ...(isDirector
                  ? [
                      {
                        value: 'monitor' as const,
                        label: 'Faculty Attendance Monitor',
                        icon: <Activity className="w-3.5 h-3.5" />,
                      },
                    ]
                  : []),
                {
                  value: 'monthly' as const,
                  label:
                    role === 'Student'
                      ? 'Monthly Visual Calendar'
                      : 'Monthly Student Record Visualizer',
                  icon: <CalendarIcon className="w-3.5 h-3.5" />,
                },
                {
                  value: 'history' as const,
                  label: 'Campus Attendance Records',
                  icon: <CalendarCheck2 className="w-3.5 h-3.5" />,
                },
              ]}
            />
          </div>

          {/* 3. ACTIVE CONTENT RENDER */}
          {activeTab === 'register' && isFacultyOrDirector && <FacultyAttendanceRegister />}

          {activeTab === 'monitor' && isDirector && <DirectorFacultyActivityMonitor />}

          {activeTab === 'dashboard' && <StudentAttendanceDashboard />}

          {activeTab === 'monthly' && <StudentMonthlyAttendanceVisualizer />}

          {activeTab === 'history' && <AttendanceAuditHistory />}
        </>
      )}

      {/* FACULTY DUTY MODAL */}
      <RightSideModal
        isOpen={isFacultyDutyModalOpen}
        onClose={() => setIsFacultyDutyModalOpen(false)}
        maxWidthClass="max-w-md"
      >
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <span className="p-1.5 rounded-lg bg-purple-50 text-purple-600">
                  <Award className="w-4 h-4" />
                </span>
                <h4 className="text-sm font-bold text-slate-900">Faculty Daily Duty Log</h4>
              </div>
              <button
                type="button"
                onClick={() => setIsFacultyDutyModalOpen(false)}
                className="text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleFacultyDutySubmit} className="space-y-3 mt-4 text-xs">
              <div>
                <label className="block font-bold text-slate-700 mb-1">Faculty Name</label>
                <input
                  type="text"
                  disabled
                  value={facultyDutyForm.facultyName}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-slate-100 text-slate-700"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Date</label>
                  <input
                    type="date"
                    value={facultyDutyForm.date}
                    onChange={(e) =>
                      setFacultyDutyForm({ ...facultyDutyForm, date: e.target.value })
                    }
                    className="w-full px-3 py-2 rounded-lg border border-slate-300"
                  />
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">Status</label>
                  <select
                    value={facultyDutyForm.status}
                    onChange={(e) =>
                      setFacultyDutyForm({
                        ...facultyDutyForm,
                        status: e.target.value as FacultyAttendanceRecord['status'],
                      })
                    }
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white"
                  >
                    <option value="Present">Present (On Campus)</option>
                    <option value="In Lecture">In Lecture</option>
                    <option value="On Leave">On Leave</option>
                    <option value="Absent">Absent</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Assigned Lecture</label>
                <input
                  type="text"
                  value={facultyDutyForm.assignedLecture}
                  onChange={(e) =>
                    setFacultyDutyForm({ ...facultyDutyForm, assignedLecture: e.target.value })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setIsFacultyDutyModalOpen(false)}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 text-slate-700 font-semibold hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-500 text-white font-bold cursor-pointer shadow-xs"
                >
                  Save Duty Record
                </button>
              </div>
            </form>
      </RightSideModal>
    </div>
  );
};
