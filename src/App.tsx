import React, { useState, useEffect, useRef, lazy, Suspense } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ERPModuleId } from './types';
import { ERPProvider, useERP } from './context/ERPContext';
import { DashboardLayoutProvider } from './context/DashboardLayoutContext';
import { Sidebar, navItems } from './components/layout/Sidebar';
import { Navbar } from './components/layout/Navbar';
import { MobileBottomNav } from './components/layout/MobileBottomNav';
import { pageTransitionVariants } from './utils/motion';
import { CampusSkeletonPreview } from './components/common/CampusSkeletonPreview';
import { useNetworkStatus } from './hooks/useNetworkStatus';
import { GradientGreyBackground } from './components/common/GradientGreyBackground';
import { ErrorBoundary } from './components/common/ErrorBoundary';

// Code-split routes, overlays & modules so initial load only fetches what the active view needs
const OverviewDashboard = lazy(() =>
  import('./components/dashboard/OverviewDashboard').then((m) => ({ default: m.OverviewDashboard }))
);
const CommandDialog = lazy(() =>
  import('./components/layout/CommandDialog').then((m) => ({ default: m.CommandDialog }))
);
const AICampusAssistant = lazy(() =>
  import('./components/ai/AICampusAssistant').then((m) => ({ default: m.AICampusAssistant }))
);
const AuthScreen = lazy(() =>
  import('./components/auth/AuthScreen').then((m) => ({ default: m.AuthScreen }))
);
const PendingApprovalScreen = lazy(() =>
  import('./components/auth/PendingApprovalScreen').then((m) => ({ default: m.PendingApprovalScreen }))
);
const SetNewPasswordScreen = lazy(() =>
  import('./components/auth/SetNewPasswordScreen').then((m) => ({ default: m.SetNewPasswordScreen }))
);
const QRStudentVerificationPage = lazy(() =>
  import('./components/modules/attendance/QRStudentVerificationPage').then((m) => ({
    default: m.QRStudentVerificationPage,
  }))
);

// Lazy-loaded ERP Module Components
const StudentsModule = lazy(() =>
  import('./components/modules/StudentsModule').then((m) => ({ default: m.StudentsModule }))
);
const FacultyModule = lazy(() =>
  import('./components/modules/FacultyModule').then((m) => ({ default: m.FacultyModule }))
);
const AdmissionsModule = lazy(() =>
  import('./components/modules/AdmissionsModule').then((m) => ({ default: m.AdmissionsModule }))
);
const AcademicsModule = lazy(() =>
  import('./components/modules/AcademicsModule').then((m) => ({ default: m.AcademicsModule }))
);
const LecturePlanModule = lazy(() =>
  import('./components/modules/LecturePlanModule').then((m) => ({ default: m.LecturePlanModule }))
);
const AttendanceModule = lazy(() =>
  import('./components/modules/AttendanceModule').then((m) => ({ default: m.AttendanceModule }))
);
const TimetableModule = lazy(() =>
  import('./components/modules/TimetableModule').then((m) => ({ default: m.TimetableModule }))
);
const ExamsModule = lazy(() =>
  import('./components/modules/ExamsModule').then((m) => ({ default: m.ExamsModule }))
);
const ResultsModule = lazy(() =>
  import('./components/modules/ResultsModule').then((m) => ({ default: m.ResultsModule }))
);
const NoticesModule = lazy(() =>
  import('./components/modules/NoticesModule').then((m) => ({ default: m.NoticesModule }))
);
const StudentPerformanceAnalyticsDashboard = lazy(() =>
  import('./components/modules/performance/StudentPerformanceAnalyticsDashboard').then((m) => ({
    default: m.StudentPerformanceAnalyticsDashboard,
  }))
);
const FinanceModule = lazy(() =>
  import('./components/modules/FinanceModule').then((m) => ({ default: m.FinanceModule }))
);
const LibraryModule = lazy(() =>
  import('./components/modules/LibraryModule').then((m) => ({ default: m.LibraryModule }))
);
const HostelModule = lazy(() =>
  import('./components/modules/HostelModule').then((m) => ({ default: m.HostelModule }))
);
const HRModule = lazy(() =>
  import('./components/modules/HRModule').then((m) => ({ default: m.HRModule }))
);
const DocumentsModule = lazy(() =>
  import('./components/modules/DocumentsModule').then((m) => ({ default: m.DocumentsModule }))
);
const ReportsModule = lazy(() =>
  import('./components/modules/ReportsModule').then((m) => ({ default: m.ReportsModule }))
);
const SettingsModule = lazy(() =>
  import('./components/modules/SettingsModule').then((m) => ({ default: m.SettingsModule }))
);
const UserFilesModule = lazy(() =>
  import('./components/modules/UserFilesModule').then((m) => ({ default: m.UserFilesModule }))
);
const ProfileModule = lazy(() =>
  import('./components/modules/ProfileModule').then((m) => ({ default: m.ProfileModule }))
);

const ModuleChunkFallback: React.FC = () => (
  <div className="w-full min-h-[320px] rounded-2xl bg-white/70 dark:bg-[#222832]/70 border border-slate-200/70 dark:border-slate-800/70 p-6 flex flex-col items-center justify-center gap-3 animate-pulse">
    <div className="w-8 h-8 rounded-full border-2 border-teal-500/30 border-t-teal-600 animate-spin" />
    <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Loading module…</p>
  </div>
);

const FullScreenChunkFallback: React.FC = () => (
  <div className="min-h-screen w-full flex items-center justify-center bg-slate-50 dark:bg-[#111419]">
    <div className="w-8 h-8 rounded-full border-2 border-teal-500/30 border-t-teal-600 animate-spin" />
  </div>
);

function ERPAppContent() {
  const {
    role,
    currentUser,
    firebaseUser,
    isAuthLoading,
    completeFirstLoginPasswordSetup,
    resubmitRoleRequest,
    logout,
  } = useERP();
  const network = useNetworkStatus();
  const [currentModule, setCurrentModule] = useState<ERPModuleId>('dashboard');
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [isCommandOpen, setIsCommandOpen] = useState(false);
  const [isAiDrawerOpen, setIsAiDrawerOpen] = useState(false);
  const [resetPasswordEmail, setResetPasswordEmail] = useState<string | null>(null);
  const [resetPasswordToken, setResetPasswordToken] = useState<string | null>(null);
  const [qrAttendanceParams, setQrAttendanceParams] = useState<{
    sessionId: string;
    token: string;
  } | null>(null);
  const mainViewportRef = useRef<HTMLElement>(null);

  // Check URL query parameters for password reset or mobile QR attendance scan redirect
  useEffect(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const mode = params.get('mode');
      if (mode === 'resetPassword') {
        setResetPasswordEmail(params.get('email') || '');
        setResetPasswordToken(params.get('token') || '');
      } else if (mode === 'qrAttendance') {
        const sid = (params.get('sid') || '').trim();
        const tok = (params.get('tok') || '').trim();
        if (sid && tok) {
          setQrAttendanceParams({ sessionId: sid, token: tok });
        }
      }
    }
  }, []);

  // Stable navigation handler to prevent unnecessary re-renders of children
  const handleSelectModule = React.useCallback((mod: ERPModuleId) => {
    setCurrentModule(mod);
  }, []);

  // Keyboard shortcut for Command Palette (Ctrl+K / Cmd+K)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault();
        setIsCommandOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  // Legitimate Password Reset flow from email link
  if (resetPasswordEmail !== null) {
    return (
      <Suspense fallback={<FullScreenChunkFallback />}>
        <SetNewPasswordScreen
          email={resetPasswordEmail}
          token={resetPasswordToken || ''}
          onComplete={() => {
            setResetPasswordEmail(null);
            setResetPasswordToken(null);
            if (typeof window !== 'undefined') {
              const cleanUrl = window.location.origin + window.location.pathname;
              window.history.replaceState({}, document.title, cleanUrl);
            }
          }}
        />
      </Suspense>
    );
  }

  // Offline or Weak Network Detection Before Loading / Streaming Page
  if (!network.isOnline) {
    return (
      <CampusSkeletonPreview
        reason="offline"
        onRetry={network.recheckConnection}
        onDismiss={() => network.setSimulatedWeakConnection(false)}
      />
    );
  }

  // Loading state while checking Firebase Auth / streaming initial records
  if (isAuthLoading) {
    return (
      <CampusSkeletonPreview
        reason="loading"
        onRetry={network.recheckConnection}
      />
    );
  }

  // Gate ERP behind Firebase sign-in / sign-up (preserve QR attendance link context during login)
  if (!firebaseUser) {
    return (
      <Suspense fallback={<FullScreenChunkFallback />}>
        {qrAttendanceParams && (
          <div className="fixed top-3 inset-x-3 z-50 max-w-lg mx-auto rounded-xl bg-teal-50/95 dark:bg-teal-950/95 border border-teal-200 dark:border-teal-800 px-4 py-3 shadow-lg text-center">
            <p className="text-xs font-bold text-teal-950 dark:text-teal-100">
              Smart QR Attendance Scan Detected
            </p>
            <p className="text-[11px] text-teal-800 dark:text-teal-200 mt-0.5">
              Sign in with your Student ERP account to complete lecture verification for session{' '}
              <span className="font-mono font-semibold">{qrAttendanceParams.sessionId}</span>.
            </p>
          </div>
        )}
        <AuthScreen />
      </Suspense>
    );
  }

  // Gate pending or rejected Director / Faculty accounts until Administrator approves
  if (
    role !== 'Admin' &&
    (currentUser.approvalStatus === 'pending' || currentUser.approvalStatus === 'rejected')
  ) {
    return (
      <Suspense fallback={<FullScreenChunkFallback />}>
        <PendingApprovalScreen
          user={currentUser}
          onSignOut={() => {
            void logout();
          }}
          onReapply={resubmitRoleRequest}
        />
      </Suspense>
    );
  }

  // First-time student login after Google Form registration: show auto-created profile & set personal password
  if (currentUser.mustChangePassword) {
    return (
      <Suspense fallback={<FullScreenChunkFallback />}>
        <SetNewPasswordScreen
          mode="firstLogin"
          email={currentUser.email}
          studentProfile={{
            name: currentUser.name,
            email: currentUser.email,
            enrollmentNo: currentUser.idNumber,
            program: currentUser.program,
            phone: currentUser.phone,
            city: currentUser.city,
            address: currentUser.address,
          }}
          onComplete={async () => {
            await completeFirstLoginPasswordSetup();
          }}
          onSignOut={() => {
            void logout();
          }}
        />
      </Suspense>
    );
  }

  // Dedicated mobile-responsive Student QR Attendance verification view when opened via Camera / Google Lens
  if (qrAttendanceParams) {
    return (
      <Suspense fallback={<FullScreenChunkFallback />}>
        <QRStudentVerificationPage
          sessionId={qrAttendanceParams.sessionId}
          token={qrAttendanceParams.token}
          onExitToDashboard={() => {
            setQrAttendanceParams(null);
            setCurrentModule('attendance');
            if (typeof window !== 'undefined') {
              const cleanUrl = window.location.origin + window.location.pathname;
              window.history.replaceState({}, document.title, cleanUrl);
            }
          }}
        />
      </Suspense>
    );
  }

  const renderModuleContent = () => {
    // Role protection check
    const currentNavItem = navItems.find((item) => item.id === currentModule);
    if (currentNavItem && !currentNavItem.roles.includes(role)) {
      return (
        <OverviewDashboard
          onNavigate={handleSelectModule}
          onOpenAiCopilot={() => setIsAiDrawerOpen(true)}
        />
      );
    }

    switch (currentModule) {
      case 'dashboard':
        return (
          <OverviewDashboard
            onNavigate={handleSelectModule}
            onOpenAiCopilot={() => setIsAiDrawerOpen(true)}
          />
        );
      case 'profile':
        return <ProfileModule />;
      case 'students':
        return <StudentsModule />;
      case 'faculty':
        return <FacultyModule />;
      case 'admissions':
        return <AdmissionsModule />;
      case 'academics':
        return <AcademicsModule />;
      case 'lectureplan':
        return <LecturePlanModule onBackToTimetable={() => handleSelectModule('timetable')} />;
      case 'attendance':
        return <AttendanceModule />;
      case 'timetable':
        return <TimetableModule onOpenLecturePlan={() => handleSelectModule('lectureplan')} />;
      case 'exams':
        return <ExamsModule />;
      case 'results':
        return <ResultsModule />;
      case 'notices':
        return <NoticesModule />;
      case 'performance':
        return <StudentPerformanceAnalyticsDashboard onNavigate={handleSelectModule} />;
      case 'finance':
        return <FinanceModule />;
      case 'library':
        return <LibraryModule />;
      case 'hostel':
        return <HostelModule />;
      case 'hr':
        return <HRModule />;
      case 'documents':
        return <DocumentsModule />;
      case 'userfiles':
        return <UserFilesModule />;
      case 'reports':
        return <ReportsModule />;
      case 'settings':
        return <SettingsModule onNavigate={handleSelectModule} />;
      default:
        return (
          <OverviewDashboard
            onNavigate={handleSelectModule}
            onOpenAiCopilot={() => setIsAiDrawerOpen(true)}
          />
        );
    }
  };

  return (
    <div className="relative flex h-screen w-screen overflow-hidden bg-slate-100 dark:bg-[#181b20] font-sans text-slate-900 dark:text-[#f8fafc] antialiased selection:bg-[#29a19c]/40 selection:text-white transition-colors duration-200">
      {/* Background Gradient Shade Effect: Dark Grey & Light Grey */}
      <GradientGreyBackground />

      {/* Sidebar Navigation */}
      <Sidebar
        currentModule={currentModule}
        onSelectModule={handleSelectModule}
        isCollapsed={isSidebarCollapsed}
        onToggleCollapse={() => setIsSidebarCollapsed((prev) => !prev)}
        role={role}
      />

      {/* Main App Workspace */}
      <div className="relative z-10 flex flex-col flex-1 min-w-0 h-full overflow-hidden bg-transparent transition-colors duration-200">
        {/* Top Navbar */}
        <Navbar
          user={currentUser}
          onOpenSearch={() => setIsCommandOpen(true)}
          onToggleAiDrawer={() => setIsAiDrawerOpen((prev) => !prev)}
          currentModule={currentModule}
          onToggleSidebar={() => setIsSidebarCollapsed((prev) => !prev)}
          onSelectModule={handleSelectModule}
          isSidebarCollapsed={isSidebarCollapsed}
        />

        {/* Dynamic Module Canvas Area */}
        <main
          ref={mainViewportRef}
          id="main-module-viewport"
          className="flex-1 overflow-y-auto overscroll-contain p-3 sm:p-4 md:p-6 pb-24 md:pb-6 bg-transparent dark:bg-transparent transition-colors duration-200"
        >
          <div className="max-w-[1440px] mx-auto space-y-4 md:space-y-6">
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={currentModule}
                variants={pageTransitionVariants}
                initial="initial"
                animate="animate"
                exit="exit"
                className="w-full"
              >
                <Suspense fallback={<ModuleChunkFallback />}>
                  {renderModuleContent()}
                </Suspense>
              </motion.div>
            </AnimatePresence>
          </div>
        </main>

        {/* Persistent Bottom Navigation Bar on Mobile View */}
        <MobileBottomNav
          currentModule={currentModule}
          onSelectModule={handleSelectModule}
          onOpenAiCopilot={() => setIsAiDrawerOpen(true)}
        />
      </div>

      {/* Global Command Palette Dialog (Cmd/Ctrl + K) — loaded on demand */}
      {isCommandOpen && (
        <Suspense fallback={null}>
          <CommandDialog
            isOpen={isCommandOpen}
            onClose={() => setIsCommandOpen(false)}
            onSelectModule={(mod) => setCurrentModule(mod)}
          />
        </Suspense>
      )}

      {/* AI Campus Assistant Drawer — loaded on demand */}
      {isAiDrawerOpen && (
        <Suspense fallback={null}>
          <AICampusAssistant
            isOpen={isAiDrawerOpen}
            onClose={() => setIsAiDrawerOpen(false)}
          />
        </Suspense>
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <ERPProvider>
        <DashboardLayoutProvider>
          <ERPAppContent />
        </DashboardLayoutProvider>
      </ERPProvider>
    </ErrorBoundary>
  );
}
