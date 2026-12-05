import { lazy, type ComponentType } from 'react';
import { ERPModuleId, UserRole } from '../types';

type ModuleImportFn<P = Record<string, unknown>> = () => Promise<{ default: ComponentType<P> }>;

const loadedModules = new Set<ERPModuleId>();
const inflightModules = new Map<ERPModuleId, Promise<unknown>>();

function createTrackedImporter<P = Record<string, unknown>>(
  id: ERPModuleId,
  importer: ModuleImportFn<P>
): ModuleImportFn<P> {
  return () => {
    const existing = inflightModules.get(id) as Promise<{ default: ComponentType<P> }> | undefined;
    if (existing) return existing;

    const promise = importer()
      .then((mod) => {
        loadedModules.add(id);
        return mod;
      })
      .catch((err) => {
        inflightModules.delete(id);
        throw err;
      });

    inflightModules.set(id, promise);
    return promise;
  };
}

export const moduleImporters = {
  dashboard: createTrackedImporter('dashboard', () =>
    import('../components/dashboard/OverviewDashboard').then((m) => ({
      default: m.OverviewDashboard,
    }))
  ),
  profile: createTrackedImporter('profile', () =>
    import('../components/modules/ProfileModule').then((m) => ({
      default: m.ProfileModule,
    }))
  ),
  students: createTrackedImporter('students', () =>
    import('../components/modules/StudentsModule').then((m) => ({
      default: m.StudentsModule,
    }))
  ),
  faculty: createTrackedImporter('faculty', () =>
    import('../components/modules/FacultyModule').then((m) => ({
      default: m.FacultyModule,
    }))
  ),
  admissions: createTrackedImporter('admissions', () =>
    import('../components/modules/AdmissionsModule').then((m) => ({
      default: m.AdmissionsModule,
    }))
  ),
  academics: createTrackedImporter('academics', () =>
    import('../components/modules/AcademicsModule').then((m) => ({
      default: m.AcademicsModule,
    }))
  ),
  lectureplan: createTrackedImporter('lectureplan', () =>
    import('../components/modules/LecturePlanModule').then((m) => ({
      default: m.LecturePlanModule,
    }))
  ),
  attendance: createTrackedImporter('attendance', () =>
    import('../components/modules/AttendanceModule').then((m) => ({
      default: m.AttendanceModule,
    }))
  ),
  timetable: createTrackedImporter('timetable', () =>
    import('../components/modules/TimetableModule').then((m) => ({
      default: m.TimetableModule,
    }))
  ),
  exams: createTrackedImporter('exams', () =>
    import('../components/modules/ExamsModule').then((m) => ({
      default: m.ExamsModule,
    }))
  ),
  results: createTrackedImporter('results', () =>
    import('../components/modules/ResultsModule').then((m) => ({
      default: m.ResultsModule,
    }))
  ),
  notices: createTrackedImporter('notices', () =>
    import('../components/modules/NoticesModule').then((m) => ({
      default: m.NoticesModule,
    }))
  ),
  performance: createTrackedImporter('performance', () =>
    import('../components/modules/performance/StudentPerformanceAnalyticsDashboard').then((m) => ({
      default: m.StudentPerformanceAnalyticsDashboard,
    }))
  ),
  finance: createTrackedImporter('finance', () =>
    import('../components/modules/FinanceModule').then((m) => ({
      default: m.FinanceModule,
    }))
  ),
  library: createTrackedImporter('library', () =>
    import('../components/modules/LibraryModule').then((m) => ({
      default: m.LibraryModule,
    }))
  ),
  hostel: createTrackedImporter('hostel', () =>
    import('../components/modules/HostelModule').then((m) => ({
      default: m.HostelModule,
    }))
  ),
  hr: createTrackedImporter('hr', () =>
    import('../components/modules/HRModule').then((m) => ({
      default: m.HRModule,
    }))
  ),
  documents: createTrackedImporter('documents', () =>
    import('../components/modules/DocumentsModule').then((m) => ({
      default: m.DocumentsModule,
    }))
  ),
  userfiles: createTrackedImporter('userfiles', () =>
    import('../components/modules/UserFilesModule').then((m) => ({
      default: m.UserFilesModule,
    }))
  ),
  reports: createTrackedImporter('reports', () =>
    import('../components/modules/ReportsModule').then((m) => ({
      default: m.ReportsModule,
    }))
  ),
  settings: createTrackedImporter('settings', () =>
    import('../components/modules/SettingsModule').then((m) => ({
      default: m.SettingsModule,
    }))
  ),
} as const;

export const LazyModules = {
  OverviewDashboard: lazy(moduleImporters.dashboard),
  ProfileModule: lazy(moduleImporters.profile),
  StudentsModule: lazy(moduleImporters.students),
  FacultyModule: lazy(moduleImporters.faculty),
  AdmissionsModule: lazy(moduleImporters.admissions),
  AcademicsModule: lazy(moduleImporters.academics),
  LecturePlanModule: lazy(moduleImporters.lectureplan),
  AttendanceModule: lazy(moduleImporters.attendance),
  TimetableModule: lazy(moduleImporters.timetable),
  ExamsModule: lazy(moduleImporters.exams),
  ResultsModule: lazy(moduleImporters.results),
  NoticesModule: lazy(moduleImporters.notices),
  StudentPerformanceAnalyticsDashboard: lazy(moduleImporters.performance),
  FinanceModule: lazy(moduleImporters.finance),
  LibraryModule: lazy(moduleImporters.library),
  HostelModule: lazy(moduleImporters.hostel),
  HRModule: lazy(moduleImporters.hr),
  DocumentsModule: lazy(moduleImporters.documents),
  UserFilesModule: lazy(moduleImporters.userfiles),
  ReportsModule: lazy(moduleImporters.reports),
  SettingsModule: lazy(moduleImporters.settings),
};

export function isModuleLoaded(id: ERPModuleId): boolean {
  return loadedModules.has(id);
}

/**
 * Prefetches a section's JS chunk ahead of click (on hover, focus, or touch start)
 * so navigating to that section happens instantaneously with zero network stall.
 */
export function prefetchModule(id: ERPModuleId): void {
  if (loadedModules.has(id) || inflightModules.has(id)) return;
  const importer = moduleImporters[id];
  if (!importer) return;
  void importer().catch(() => {
    // Ignore transient network errors during speculative prefetch; Suspense will retry on click
  });
}

const ROLE_PRIORITY_MODULES: Record<UserRole, ERPModuleId[]> = {
  Admin: [
    'attendance',
    'timetable',
    'students',
    'admissions',
    'faculty',
    'academics',
    'exams',
    'results',
    'notices',
    'performance',
    'finance',
    'library',
    'hostel',
    'hr',
    'documents',
    'userfiles',
    'reports',
    'settings',
    'profile',
    'lectureplan',
  ],
  Director: [
    'attendance',
    'timetable',
    'faculty',
    'students',
    'academics',
    'exams',
    'results',
    'notices',
    'performance',
    'library',
    'documents',
    'userfiles',
    'settings',
    'profile',
    'lectureplan',
  ],
  Faculty: [
    'attendance',
    'timetable',
    'lectureplan',
    'students',
    'academics',
    'exams',
    'results',
    'notices',
    'performance',
    'library',
    'documents',
    'userfiles',
    'settings',
    'profile',
  ],
  Student: [
    'attendance',
    'timetable',
    'academics',
    'exams',
    'results',
    'notices',
    'performance',
    'documents',
    'userfiles',
    'settings',
    'profile',
  ],
};

/**
 * Quietly warms role-relevant ERP section chunks during browser idle windows
 * in small staggered batches so switching sections never waits on cold downloads.
 * Respects Save-Data / slow cellular connections.
 */
export function prefetchRoleModulesInIdle(role: UserRole): () => void {
  if (typeof window === 'undefined') return () => {};

  const nav = navigator as Navigator & {
    connection?: { saveData?: boolean; effectiveType?: string };
  };
  if (nav.connection?.saveData || nav.connection?.effectiveType === '2g' || nav.connection?.effectiveType === 'slow-2g') {
    return () => {};
  }

  const queue = [...(ROLE_PRIORITY_MODULES[role] || ROLE_PRIORITY_MODULES.Student)];
  let cancelled = false;
  let timerId: number | null = null;
  let idleId: number | null = null;

  const scheduleNext = () => {
    if (cancelled || queue.length === 0) return;

    const runBatch = () => {
      if (cancelled) return;
      // Prefetch 2 modules per idle slice so main thread stays responsive
      const batch = queue.splice(0, 2);
      batch.forEach((modId) => prefetchModule(modId));
      if (queue.length > 0 && !cancelled) {
        timerId = window.setTimeout(scheduleNext, 350);
      }
    };

    if (typeof window.requestIdleCallback === 'function') {
      idleId = window.requestIdleCallback(runBatch, { timeout: 1500 });
    } else {
      timerId = window.setTimeout(runBatch, 220);
    }
  };

  // Start warming 600ms after initial workspace paint so first render stays completely uncontended
  timerId = window.setTimeout(scheduleNext, 600);

  return () => {
    cancelled = true;
    if (timerId !== null) window.clearTimeout(timerId);
    if (idleId !== null && typeof window.cancelIdleCallback === 'function') {
      window.cancelIdleCallback(idleId);
    }
  };
}
