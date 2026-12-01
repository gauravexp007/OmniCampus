import React, { useEffect, useRef, useState, useCallback } from 'react';
import { QRCodeCanvas } from 'qrcode.react';
import {
  QrCode,
  RefreshCw,
  Copy,
  Check,
  Download,
  ExternalLink,
  FileSpreadsheet,
  Link2,
  Plus,
  AlertCircle,
  CheckCircle2,
  X,
  Unlink,
  Pencil,
  Mail,
  Send,
  Loader2,
  UserPlus,
} from 'lucide-react';
import { useERP } from '../../context/ERPContext';
import { AdmissionCandidate } from '../../types';
import {
  initGoogleFormsAuth,
  signInGoogleForms,
  getGoogleFormsAccessToken,
  createStudentRegistrationForm,
  linkExistingGoogleForm,
  fetchGoogleFormResponses,
} from '../../services/googleFormsService';

const REGISTRATION_FIELDS = [
  'Name',
  'Email',
  'Phone Number',
  'Address',
  'City',
  'Course Preferred',
];

interface AdmissionQRFormPanelProps {
  compact?: boolean;
  onOpenAdmissions?: () => void;
}

export const AdmissionQRFormPanel: React.FC<AdmissionQRFormPanelProps> = ({
  compact = false,
  onOpenAdmissions,
}) => {
  const {
    role,
    courses,
    currentUser,
    admissions,
    admissionFormConfig,
    saveAdmissionFormConfig,
    clearAdmissionFormConfig,
    importGoogleFormSubmissions,
    onboardAndEmailRegisteredStudent,
  } = useERP();

  const [accessToken, setAccessToken] = useState<string | null>(() =>
    getGoogleFormsAccessToken()
  );
  const [needsAuth, setNeedsAuth] = useState<boolean>(() => !getGoogleFormsAccessToken());
  const [isConnecting, setIsConnecting] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [copied, setCopied] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  // Confirmation dialog for creating/replacing/unlinking Google Form
  const [confirmAction, setConfirmAction] = useState<'create' | 'recreate' | 'unlink' | null>(null);

  // Explicit confirmation modal for provisioning student profile + sending Gmail login credentials
  const [pendingConfirmCandidates, setPendingConfirmCandidates] = useState<
    AdmissionCandidate[] | null
  >(null);
  const [isSendingEmails, setIsSendingEmails] = useState(false);
  const [emailSendProgress, setEmailSendProgress] = useState<{
    current: number;
    total: number;
    currentName: string;
  } | null>(null);

  // Link existing Google Form input toggle
  const [showLinkExisting, setShowLinkExisting] = useState(false);
  const [existingFormInput, setExistingFormInput] = useState('');
  const [isLinking, setIsLinking] = useState(false);

  const qrContainerRef = useRef<HTMLDivElement>(null);
  const syncInProgressRef = useRef(false);
  const configRef = useRef(admissionFormConfig);
  configRef.current = admissionFormConfig;
  const importFnRef = useRef(importGoogleFormSubmissions);
  importFnRef.current = importGoogleFormSubmissions;
  const saveConfigFnRef = useRef(saveAdmissionFormConfig);
  saveConfigFnRef.current = saveAdmissionFormConfig;
  const isSendingRef = useRef(isSendingEmails);
  isSendingRef.current = isSendingEmails;

  const formatErrorMessage = (err: unknown, fallback: string): string => {
    if (err instanceof Error) {
      try {
        const parsed = JSON.parse(err.message);
        if (parsed && typeof parsed.error === 'string' && parsed.error.trim()) {
          return parsed.error;
        }
      } catch {
        // Not JSON wrapped
      }
      return err.message || fallback;
    }
    return fallback;
  };

  const pendingEmailCandidates = admissions.filter(
    (c) =>
      c.source === 'Google Form' &&
      c.registrationEmailStatus !== 'Sent' &&
      Boolean(
        c.email &&
          c.email.includes('@') &&
          c.email.trim().toLowerCase() !== 'not-provided@email.com'
      )
  );

  useEffect(() => {
    const unsubscribe = initGoogleFormsAuth(
      (_user, token) => {
        setAccessToken(token);
        setNeedsAuth(false);
      },
      () => {
        setAccessToken(null);
        setNeedsAuth(true);
      }
    );
    return () => unsubscribe();
  }, []);

  const handleGoogleConnect = async (): Promise<string | null> => {
    setErrorMsg(null);
    setStatusMsg(null);
    setIsConnecting(true);
    try {
      const result = await signInGoogleForms();
      setAccessToken(result.accessToken);
      setNeedsAuth(false);
      setStatusMsg('Connected to Google Forms & Gmail.');
      return result.accessToken;
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Google sign-in was cancelled or failed.';
      setErrorMsg(msg);
      return null;
    } finally {
      setIsConnecting(false);
    }
  };

  const executeSendRegistrationEmails = useCallback(
    async (candidates: AdmissionCandidate[]) => {
      setPendingConfirmCandidates(null);
      if (candidates.length === 0) return;

      setErrorMsg(null);
      setStatusMsg(null);

      let token = getGoogleFormsAccessToken() || accessToken;
      if (!token) {
        token = await handleGoogleConnect();
        if (!token) return;
      }

      setIsSendingEmails(true);
      let sentCount = 0;
      let existingAccountCount = 0;
      const errors: string[] = [];

      try {
        for (let i = 0; i < candidates.length; i++) {
          const cand = candidates[i];
          setEmailSendProgress({
            current: i + 1,
            total: candidates.length,
            currentName: cand.candidateName,
          });
          const result = await onboardAndEmailRegisteredStudent(cand, token);
          if (result.ok && result.emailSent) {
            sentCount += 1;
            if (result.alreadyExisted) {
              existingAccountCount += 1;
            }
          } else if (result.error) {
            errors.push(`${cand.candidateName}: ${result.error}`);
          }
        }

        if (sentCount > 0) {
          const suffix =
            existingAccountCount > 0
              ? ` (${existingAccountCount} already had an active account and received a confirmation mail).`
              : ' with a unique one-time login password.';
          setStatusMsg(
            `Created student ${sentCount === 1 ? 'profile' : 'profiles'} and sent Registration Successful ${
              sentCount === 1 ? 'email' : 'emails'
            } to ${sentCount} ${sentCount === 1 ? 'student' : 'students'}${suffix}`
          );
        }

        if (errors.length > 0) {
          setErrorMsg(errors.join(' | '));
          if (!getGoogleFormsAccessToken()) {
            setAccessToken(null);
            setNeedsAuth(true);
          }
        }
      } finally {
        setIsSendingEmails(false);
        setEmailSendProgress(null);
      }
    },
    [accessToken, onboardAndEmailRegisteredStudent]
  );

  const handleSyncResponses = useCallback(
    async (silent = false) => {
      const activeConfig = configRef.current;
      if (!activeConfig) return;
      if (syncInProgressRef.current) return;

      const token = getGoogleFormsAccessToken() || accessToken;
      if (!token) {
        setNeedsAuth(true);
        if (!silent) {
          setErrorMsg('Please sign in with Google to sync responses from Google Forms.');
        }
        return;
      }

      syncInProgressRef.current = true;
      setIsSyncing(true);
      if (!silent) {
        setErrorMsg(null);
        setStatusMsg(null);
      }

      try {
        const { submissions, updatedFieldQuestionIds } = await fetchGoogleFormResponses(
          token,
          activeConfig
        );

        // Save any refreshed field mappings cleanly
        if (
          JSON.stringify(updatedFieldQuestionIds) !==
          JSON.stringify(activeConfig.fieldQuestionIds || {})
        ) {
          await saveConfigFnRef.current({
            ...activeConfig,
            fieldQuestionIds: updatedFieldQuestionIds,
          });
        }

        const { importedCount, newlyImported } = await importFnRef.current(submissions);
        if (importedCount > 0) {
          const emailEligible = newlyImported.filter((c) =>
            Boolean(
              c.email &&
                c.email.includes('@') &&
                c.email.trim().toLowerCase() !== 'not-provided@email.com'
            )
          );
          setStatusMsg(
            `Saved ${importedCount} new student ${
              importedCount === 1 ? 'registration' : 'registrations'
            } in Admissions.${
              emailEligible.length > 0
                ? ' Review and confirm below to create student profiles & send login passwords via Gmail.'
                : ''
            }`
          );
          if (!silent && emailEligible.length > 0 && !isSendingRef.current) {
            setPendingConfirmCandidates(emailEligible);
          }
        } else if (!silent) {
          setStatusMsg(
            `Synced successfully. Total responses on form: ${submissions.length} (all up to date).`
          );
        }
      } catch (err) {
        const msg = formatErrorMessage(err, 'Failed to sync Google Form responses.');
        if (!getGoogleFormsAccessToken()) {
          setAccessToken(null);
          setNeedsAuth(true);
        }
        if (!silent) {
          setErrorMsg(msg);
        }
      } finally {
        syncInProgressRef.current = false;
        setIsSyncing(false);
      }
    },
    [accessToken]
  );

  // Auto-sync when Admin is connected and form exists (initial + every 30s, strictly without loop churn)
  useEffect(() => {
    if (role !== 'Admin' || !admissionFormConfig?.formId || !accessToken) return;
    void handleSyncResponses(true);
    const interval = window.setInterval(() => {
      void handleSyncResponses(true);
    }, 30000);
    return () => window.clearInterval(interval);
  }, [role, admissionFormConfig?.formId, accessToken, handleSyncResponses]);

  const executeCreateForm = async () => {
    setConfirmAction(null);
    setErrorMsg(null);
    setStatusMsg(null);

    let token = getGoogleFormsAccessToken() || accessToken;
    if (!token) {
      token = await handleGoogleConnect();
      if (!token) return;
    }

    setIsCreating(true);
    try {
      const courseOptions = courses.map((c) => `${c.code} - ${c.title}`);
      const createdConfig = await createStudentRegistrationForm(
        token,
        courseOptions,
        currentUser?.email
      );
      await saveAdmissionFormConfig(createdConfig);
      setStatusMsg(
        'Google Registration Form created and QR code generated. Students can now scan and submit!'
      );
    } catch (err) {
      const msg = formatErrorMessage(err, 'Unable to create Google Registration Form.');
      setErrorMsg(msg);
      if (!getGoogleFormsAccessToken()) {
        setAccessToken(null);
        setNeedsAuth(true);
      }
    } finally {
      setIsCreating(false);
    }
  };

  const executeUnlinkForm = async () => {
    setConfirmAction(null);
    setErrorMsg(null);
    setStatusMsg(null);
    await clearAdmissionFormConfig();
    setStatusMsg('Registration form unlinked from the Admin portal.');
  };

  const handleLinkExisting = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!existingFormInput.trim()) return;
    setErrorMsg(null);
    setStatusMsg(null);

    let token = getGoogleFormsAccessToken() || accessToken;
    if (!token) {
      token = await handleGoogleConnect();
      if (!token) return;
    }

    setIsLinking(true);
    try {
      const linked = await linkExistingGoogleForm(
        token,
        existingFormInput,
        currentUser?.email
      );
      await saveAdmissionFormConfig(linked);
      setShowLinkExisting(false);
      setExistingFormInput('');
      setStatusMsg('Existing Google Form linked and QR code generated.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to link Google Form.');
    } finally {
      setIsLinking(false);
    }
  };

  const handleCopyLink = async () => {
    if (!admissionFormConfig?.responderUri) return;
    try {
      await navigator.clipboard.writeText(admissionFormConfig.responderUri);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setErrorMsg('Unable to copy link automatically.');
    }
  };

  const handleDownloadQR = () => {
    const canvas = qrContainerRef.current?.querySelector('canvas');
    if (!canvas) return;

    // Draw onto a padded white card canvas for crisp printable download
    const pad = 32;
    const footerHeight = 48;
    const exportCanvas = document.createElement('canvas');
    exportCanvas.width = canvas.width + pad * 2;
    exportCanvas.height = canvas.height + pad * 2 + footerHeight;
    const ctx = exportCanvas.getContext('2d');
    if (!ctx) return;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, exportCanvas.width, exportCanvas.height);
    ctx.drawImage(canvas, pad, pad);

    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 14px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(
      'Scan to Open Student Registration Form',
      exportCanvas.width / 2,
      canvas.height + pad + 26
    );
    ctx.fillStyle = '#64748b';
    ctx.font = '11px sans-serif';
    ctx.fillText(
      'OmniCampus Admissions Office',
      exportCanvas.width / 2,
      canvas.height + pad + 44
    );

    const link = document.createElement('a');
    link.download = 'student-admission-registration-qr.png';
    link.href = exportCanvas.toDataURL('image/png');
    link.click();
  };

  if (role !== 'Admin') return null;

  return (
    <>
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        {/* Top bar */}
        <div className="px-4 py-3.5 md:px-5 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0 border border-indigo-100">
              <QrCode className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-slate-900 truncate">
                Student Registration QR Code (Google Form + Gmail)
              </h3>
              <p className="text-[11px] text-slate-500">
                Saves registrations in Admin, creates student profiles & emails unique login passwords
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {pendingEmailCandidates.length > 0 && (
              <button
                type="button"
                onClick={() => setPendingConfirmCandidates(pendingEmailCandidates)}
                disabled={isSendingEmails}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white text-xs font-semibold transition-colors cursor-pointer"
              >
                {isSendingEmails ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Send className="w-3.5 h-3.5" />
                )}
                <span>
                  {isSendingEmails
                    ? 'Sending Mails...'
                    : `Send Login Mails (${pendingEmailCandidates.length})`}
                </span>
              </button>
            )}

            {admissionFormConfig && !needsAuth && (
              <button
                type="button"
                onClick={() => handleSyncResponses(false)}
                disabled={isSyncing}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-white text-xs font-semibold transition-colors cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
                <span>{isSyncing ? 'Syncing...' : 'Sync Responses'}</span>
              </button>
            )}

            {onOpenAdmissions && (
              <button
                type="button"
                onClick={onOpenAdmissions}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold transition-colors cursor-pointer"
              >
                <span>Open Admissions</span>
              </button>
            )}
          </div>
        </div>

        <div className="p-4 md:p-5 space-y-4">
          {/* Error / Status banners */}
          {errorMsg && (
            <div className="flex items-start gap-2 p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span className="flex-1">{errorMsg}</span>
              <button
                type="button"
                onClick={() => setErrorMsg(null)}
                className="text-rose-500 hover:text-rose-700"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {statusMsg && (
            <div className="flex items-start gap-2 p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span className="flex-1">{statusMsg}</span>
              <button
                type="button"
                onClick={() => setStatusMsg(null)}
                className="text-emerald-500 hover:text-emerald-700"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {isSendingEmails && emailSendProgress && (
            <div className="flex items-center gap-2.5 p-3 rounded-lg bg-indigo-50 border border-indigo-200 text-indigo-800 text-xs">
              <Loader2 className="w-4 h-4 animate-spin shrink-0 text-indigo-600" />
              <span>
                Creating student profile & sending registration email ({emailSendProgress.current}/
                {emailSendProgress.total}): <strong>{emailSendProgress.currentName}</strong>
              </span>
            </div>
          )}

          {!isSendingEmails && pendingEmailCandidates.length > 0 && (
            <div className="p-3 rounded-lg bg-indigo-50/70 border border-indigo-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-2 text-xs text-indigo-900">
                <Mail className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold">
                    {pendingEmailCandidates.length} newly registered{' '}
                    {pendingEmailCandidates.length === 1 ? 'student is' : 'students are'} ready for
                    account activation & login email
                  </p>
                  <p className="text-[11px] text-indigo-700/90 mt-0.5">
                    Confirm to generate a unique login password, create their student profile, and
                    send the Registration Successful email via Gmail.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPendingConfirmCandidates(pendingEmailCandidates)}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold shrink-0 transition-colors cursor-pointer"
              >
                <UserPlus className="w-3.5 h-3.5" />
                <span>Review & Send ({pendingEmailCandidates.length})</span>
              </button>
            </div>
          )}

          {/* Main Grid: QR Display + Form Controls */}
          {admissionFormConfig ? (
            <div
              className={`grid gap-5 items-center ${
                compact ? 'grid-cols-1 md:grid-cols-[200px_1fr]' : 'grid-cols-1 lg:grid-cols-[230px_1fr]'
              }`}
            >
              {/* Scannable QR Code Card (Always high-contrast white surface for camera scanning) */}
              <div className="flex flex-col items-center">
                <div
                  ref={qrContainerRef}
                  className="bg-white p-3.5 rounded-xl border-2 border-slate-200 shadow-xs inline-flex items-center justify-center"
                >
                  <QRCodeCanvas
                    value={admissionFormConfig.responderUri}
                    size={compact ? 164 : 188}
                    level="M"
                    bgColor="#ffffff"
                    fgColor="#0f172a"
                    includeMargin={false}
                  />
                </div>
                <p className="text-[11px] font-medium text-slate-500 mt-2 text-center">
                  Scan with any phone camera
                </p>
              </div>

              {/* Details & Actions */}
              <div className="space-y-3.5 min-w-0">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h4 className="text-sm font-bold text-slate-900">
                      {admissionFormConfig.title}
                    </h4>
                    <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                      Active Google Form
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 mt-1 break-all">
                    {admissionFormConfig.responderUri}
                  </p>
                  {admissionFormConfig.lastSyncedAt && (
                    <p className="text-[11px] text-slate-400 mt-1">
                      Last synced: {new Date(admissionFormConfig.lastSyncedAt).toLocaleString()}
                      {typeof admissionFormConfig.totalSyncedResponses === 'number'
                        ? ` · ${admissionFormConfig.totalSyncedResponses} form response${
                            admissionFormConfig.totalSyncedResponses === 1 ? '' : 's'
                          }`
                        : ''}
                    </p>
                  )}
                </div>

                {/* Included Registration Fields */}
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1.5">
                    Included Student Registration Fields
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {REGISTRATION_FIELDS.map((field) => (
                      <span
                        key={field}
                        className="px-2 py-0.5 rounded-md text-[11px] font-medium bg-slate-100 text-slate-700 border border-slate-200"
                      >
                        {field}
                      </span>
                    ))}
                  </div>
                </div>

                {/* Google Sign-In prompt if access token is not yet active in this browser session */}
                {needsAuth && (
                  <div className="p-3 rounded-lg bg-amber-50/70 border border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <p className="text-xs text-amber-900">
                      Sign in with Google to pull new student responses and send registration login emails via Gmail.
                    </p>
                    <button
                      type="button"
                      onClick={handleGoogleConnect}
                      disabled={isConnecting}
                      className="inline-flex items-center justify-center gap-2.5 px-3.5 py-2 rounded-lg bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 text-xs font-semibold shadow-2xs transition-colors shrink-0 cursor-pointer"
                    >
                      <GoogleGIcon />
                      <span>{isConnecting ? 'Signing in...' : 'Sign in with Google'}</span>
                    </button>
                  </div>
                )}

                {/* Action buttons */}
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={handleDownloadQR}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition-colors cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Download QR</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleCopyLink}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold transition-colors cursor-pointer"
                  >
                    {copied ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                        <span className="text-emerald-700">Copied Link</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Copy Form Link</span>
                      </>
                    )}
                  </button>

                  <a
                    href={admissionFormConfig.responderUri}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold transition-colors"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Open Form</span>
                  </a>

                  <a
                    href={admissionFormConfig.editUri}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold transition-colors"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    <span>Edit in Google Forms</span>
                  </a>

                  <button
                    type="button"
                    onClick={() => setConfirmAction('recreate')}
                    disabled={isCreating}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-600 text-xs font-semibold transition-colors cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>New Form</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setConfirmAction('unlink')}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-rose-200 hover:bg-rose-50 text-rose-600 text-xs font-semibold transition-colors cursor-pointer"
                    title="Unlink this form from the portal"
                  >
                    <Unlink className="w-3.5 h-3.5" />
                    <span>Unlink</span>
                  </button>
                </div>
              </div>
            </div>
          ) : (
            /* Empty / Setup State — Create or Link Google Registration Form */
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 p-4 rounded-xl bg-slate-50 border border-slate-200/80">
              <div className="space-y-2 max-w-xl">
                <div className="flex items-center gap-2">
                  <FileSpreadsheet className="w-4 h-4 text-indigo-600" />
                  <h4 className="text-sm font-bold text-slate-900">
                    Generate Student Admission Google Form & QR Code
                  </h4>
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Create a live Google Form with{' '}
                  <span className="font-semibold text-slate-800">
                    Name, Email, Phone Number, Address, City, and Course Preferred
                  </span>
                  . A scannable QR code will appear immediately, and submitted student entries will
                  arrive in Admissions.
                </p>
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  {REGISTRATION_FIELDS.map((field) => (
                    <span
                      key={field}
                      className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-white text-slate-600 border border-slate-200"
                    >
                      {field}
                    </span>
                  ))}
                </div>
              </div>

              <div className="flex flex-col sm:flex-row md:flex-col gap-2 shrink-0">
                {needsAuth ? (
                  <button
                    type="button"
                    onClick={handleGoogleConnect}
                    disabled={isConnecting}
                    className="inline-flex items-center justify-center gap-2.5 px-4 py-2.5 rounded-lg bg-white hover:bg-slate-50 border border-slate-300 text-slate-800 text-xs font-semibold shadow-2xs transition-colors cursor-pointer"
                  >
                    <GoogleGIcon />
                    <span>{isConnecting ? 'Connecting...' : 'Sign in with Google'}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmAction('create')}
                    disabled={isCreating}
                    className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-white text-xs font-semibold transition-colors cursor-pointer"
                  >
                    <QrCode className="w-4 h-4" />
                    <span>
                      {isCreating ? 'Creating Google Form...' : 'Create Google Form & QR'}
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setShowLinkExisting((prev) => !prev)}
                  className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition-colors cursor-pointer"
                >
                  <Link2 className="w-3.5 h-3.5" />
                  <span>Link Existing Form</span>
                </button>
              </div>
            </div>
          )}

          {/* Optional Link Existing Form input */}
          {showLinkExisting && (
            <form
              onSubmit={handleLinkExisting}
              className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 flex flex-col sm:flex-row gap-2"
            >
              <input
                type="text"
                value={existingFormInput}
                onChange={(e) => setExistingFormInput(e.target.value)}
                placeholder="Paste Google Form edit URL (https://docs.google.com/forms/d/.../edit) or Form ID"
                className="flex-1 px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-800 focus:outline-hidden focus:ring-1 focus:ring-indigo-500"
              />
              <div className="flex items-center gap-2">
                <button
                  type="submit"
                  disabled={isLinking || !existingFormInput.trim()}
                  className="px-3.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
                >
                  {isLinking ? 'Linking...' : 'Link Form'}
                </button>
                <button
                  type="button"
                  onClick={() => setShowLinkExisting(false)}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 text-xs font-semibold cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}
        </div>
      </div>

      {/* Explicit User Confirmation Modal for Mutating Google Forms / Portal Link */}
      {confirmAction && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 shadow-xl max-w-md w-full p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h4 className="text-sm font-bold text-slate-900">
                  {confirmAction === 'unlink'
                    ? 'Unlink Registration Form?'
                    : confirmAction === 'recreate'
                    ? 'Create a New Google Registration Form?'
                    : 'Create Student Registration Google Form?'}
                </h4>
                <p className="text-xs text-slate-500 mt-1">
                  {confirmAction === 'unlink'
                    ? 'This removes the QR code link from the Admin portal. Your Google Form in Google Drive and existing Admissions records will remain untouched.'
                    : 'This will create and publish a new Google Form in your connected Google account with the following 6 required fields:'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setConfirmAction(null)}
                className="p-1 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {confirmAction !== 'unlink' && (
              <div className="bg-slate-50 rounded-lg p-3 border border-slate-200 space-y-1.5">
                <p className="text-[11px] font-bold text-slate-700">
                  Form Title: Student Admission Registration Form
                </p>
                <ul className="grid grid-cols-2 gap-1 text-xs text-slate-600">
                  {REGISTRATION_FIELDS.map((field) => (
                    <li key={field} className="flex items-center gap-1.5">
                      <span className="w-1.5 h-1.5 rounded-full bg-indigo-500" />
                      <span>{field}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setConfirmAction(null)}
                className="px-3.5 py-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={confirmAction === 'unlink' ? executeUnlinkForm : executeCreateForm}
                className={`px-3.5 py-1.5 rounded-lg text-white text-xs font-semibold cursor-pointer ${
                  confirmAction === 'unlink'
                    ? 'bg-rose-600 hover:bg-rose-500'
                    : 'bg-indigo-600 hover:bg-indigo-500'
                }`}
              >
                {confirmAction === 'unlink' ? 'Confirm Unlink' : 'Confirm & Create Form'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Explicit User Confirmation Modal for Provisioning Student Profile & Sending Gmail Credentials */}
      {pendingConfirmCandidates && pendingConfirmCandidates.length > 0 && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 shadow-xl max-w-lg w-full p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <div className="w-9 h-9 rounded-lg bg-emerald-50 text-emerald-600 border border-emerald-200 flex items-center justify-center shrink-0">
                  <Mail className="w-4 h-4" />
                </div>
                <div>
                  <h4 className="text-sm font-bold text-slate-900">
                    Confirm & Send Registration Successful{' '}
                    {pendingConfirmCandidates.length === 1 ? 'Email' : 'Emails'}?
                  </h4>
                  <p className="text-xs text-slate-500 mt-1">
                    Confirming will create a Student Profile with a unique one-time login password
                    (authorized for the student&apos;s registered email only) and send a
                    Registration Successful email from your connected Gmail account.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPendingConfirmCandidates(null)}
                className="p-1 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="bg-slate-50 rounded-lg border border-slate-200 max-h-56 overflow-y-auto divide-y divide-slate-200/70">
              {pendingConfirmCandidates.map((cand) => (
                <div key={cand.id} className="px-3 py-2.5 flex items-center justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <p className="font-semibold text-slate-900 truncate">{cand.candidateName}</p>
                    <p className="text-[11px] text-indigo-700 font-medium truncate">{cand.email}</p>
                  </div>
                  <span className="text-[10px] font-medium text-slate-500 text-right shrink-0 max-w-[160px] truncate">
                    {cand.programApplied}
                  </span>
                </div>
              ))}
            </div>

            <p className="text-[11px] text-slate-500 leading-relaxed">
              Students will be prompted to create their own personal password immediately upon their
              first login using their registered email.
            </p>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setPendingConfirmCandidates(null)}
                className="px-3.5 py-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => executeSendRegistrationEmails(pendingConfirmCandidates)}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                <span>
                  Confirm & Send via Gmail ({pendingConfirmCandidates.length})
                </span>
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};

const GoogleGIcon: React.FC = () => (
  <svg
    version="1.1"
    xmlns="http://www.w3.org/2000/svg"
    viewBox="0 0 48 48"
    className="w-4 h-4 shrink-0 block"
  >
    <path
      fill="#EA4335"
      d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
    />
    <path
      fill="#4285F4"
      d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
    />
    <path
      fill="#FBBC05"
      d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
    />
    <path
      fill="#34A853"
      d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
    />
    <path fill="none" d="M0 0h48v48H0z" />
  </svg>
);
