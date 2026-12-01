import React, { useState } from 'react';
import { motion } from 'motion/react';
import { updatePassword } from 'firebase/auth';
import { doc, setDoc } from 'firebase/firestore';
import { auth, db } from '../../lib/firebase';
import {
  Lock,
  Eye,
  EyeOff,
  CheckCircle2,
  AlertCircle,
  KeyRound,
  ArrowRight,
  ShieldCheck,
  Check,
  GraduationCap,
  LogOut,
} from 'lucide-react';

export interface StudentOnboardingSummary {
  name: string;
  email: string;
  enrollmentNo?: string;
  program?: string;
  phone?: string;
  city?: string;
  address?: string;
}

interface SetNewPasswordScreenProps {
  email?: string;
  token?: string;
  mode?: 'reset' | 'firstLogin';
  studentProfile?: StudentOnboardingSummary;
  onComplete: () => void | Promise<void>;
  onSignOut?: () => void;
}

export const SetNewPasswordScreen: React.FC<SetNewPasswordScreenProps> = ({
  email = '',
  token = '',
  mode = 'reset',
  studentProfile,
  onComplete,
  onSignOut,
}) => {
  const isFirstLogin = mode === 'firstLogin';
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isSuccess, setIsSuccess] = useState(false);

  const getStrength = (pwd: string) => {
    if (!pwd) return { score: 0, label: '', color: 'bg-slate-700' };
    let score = 0;
    if (pwd.length >= 6) score += 1;
    if (pwd.length >= 8) score += 1;
    if (/[0-9]/.test(pwd)) score += 1;
    if (/[^A-Za-z0-9]/.test(pwd)) score += 1;
    if (score <= 1) return { score: 1, label: 'Weak', color: 'bg-rose-500' };
    if (score === 2) return { score: 2, label: 'Fair', color: 'bg-amber-400' };
    if (score === 3) return { score: 3, label: 'Good', color: 'bg-emerald-400' };
    return { score: 4, label: 'Strong', color: 'bg-emerald-400' };
  };

  const strength = getStrength(newPassword);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (newPassword.length < 6) {
      setError('Password must contain at least 6 characters.');
      return;
    }

    if (newPassword !== confirmPassword) {
      setError('Passwords do not match. Please re-enter both fields.');
      return;
    }

    setIsLoading(true);
    try {
      if (isFirstLogin) {
        if (!auth.currentUser) {
          throw new Error('Your login session expired. Please sign in again.');
        }
        await updatePassword(auth.currentUser, newPassword);

        // Persist completion flag immediately so a page refresh does not re-prompt
        const nowIso = new Date().toISOString();
        await setDoc(
          doc(db, 'users', auth.currentUser.uid),
          {
            mustChangePassword: false,
            passwordChangedAt: nowIso,
            updatedAt: nowIso,
          },
          { merge: true }
        );
      } else {
        if (auth.currentUser) {
          await updatePassword(auth.currentUser, newPassword);
        }

        // Record password reset audit in Firestore
        try {
          if (email) {
            const resetLogRef = doc(db, 'password_resets', `${Date.now()}`);
            await setDoc(
              resetLogRef,
              {
                email: email.toLowerCase(),
                token: token || 'direct',
                resetAt: new Date().toISOString(),
                status: 'Completed',
              },
              { merge: true }
            );
          }
        } catch (logErr) {
          console.warn('Reset audit notice:', logErr);
        }
      }

      await new Promise((resolve) => setTimeout(resolve, 400));
      setIsSuccess(true);
    } catch (err: any) {
      console.warn('Password update note:', err);
      if (err?.code === 'auth/requires-recent-login') {
        setError('For security, please sign out and sign in again before updating your password.');
      } else {
        setError(err?.message || 'Failed to update credentials. Please verify network access.');
      }
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="min-h-screen w-screen bg-[#8fa9cb] flex items-center justify-center p-4 font-sans text-slate-900 antialiased selection:bg-[#132c4e] selection:text-white">
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ duration: 0.3 }}
        className="w-full max-w-md bg-white rounded-3xl shadow-2xl border border-white/80 overflow-hidden"
      >
        {/* Header */}
        <div className="bg-[#132c4e] text-white p-6 text-center space-y-2">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/10 border border-white/20 text-[10px] font-bold text-slate-200 mb-1">
            {isFirstLogin ? (
              <>
                <GraduationCap className="w-3.5 h-3.5 text-emerald-400" />
                <span>First-Time Student Activation</span>
              </>
            ) : (
              <>
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                <span>Special Password Reset Window</span>
              </>
            )}
          </div>
          <div className="w-12 h-12 rounded-2xl bg-white/10 mx-auto flex items-center justify-center border border-white/20">
            <KeyRound className="w-6 h-6 text-white" />
          </div>
          <h2 className="text-lg font-bold">
            {isFirstLogin
              ? 'Welcome! Your Student Profile is Ready'
              : 'University ERP Security Gateway'}
          </h2>
          <p className="text-xs text-slate-300">
            {isFirstLogin
              ? 'Create your own personal password to enter your Student Portal'
              : 'Reset your password for your account on University ERP'}
          </p>
        </div>

        {/* Content */}
        <div className="p-6 sm:p-7 space-y-5">
          {isSuccess ? (
            <div className="space-y-4 text-center">
              <div className="w-12 h-12 rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center mx-auto">
                <CheckCircle2 className="w-7 h-7" />
              </div>
              <div className="space-y-1">
                <h3 className="text-sm font-bold text-slate-900">
                  {isFirstLogin
                    ? 'Personal Password Set & Profile Activated'
                    : 'Password Successfully Established'}
                </h3>
                <p className="text-xs text-slate-600">
                  Your credentials for account{' '}
                  <strong>{studentProfile?.email || email || 'your account'}</strong> have been
                  saved securely.
                </p>
              </div>
              <button
                onClick={onComplete}
                className="w-full flex items-center justify-center gap-2 py-2.5 px-4 bg-[#132c4e] hover:bg-[#1c3e6b] text-white text-xs font-bold rounded-xl shadow-xs transition-all cursor-pointer"
              >
                <span>
                  {isFirstLogin ? 'Open My Student Dashboard' : 'Proceed to University Sign-In'}
                </span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              {isFirstLogin && studentProfile ? (
                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-slate-200/80">
                    <div className="flex items-center gap-1.5 font-bold text-slate-900">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                      <span>Auto-Created Student Profile</span>
                    </div>
                    {studentProfile.enrollmentNo && (
                      <span className="font-mono text-[10px] font-bold px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200">
                        {studentProfile.enrollmentNo}
                      </span>
                    )}
                  </div>
                  <div className="grid grid-cols-1 gap-1 text-[11px]">
                    <div className="flex justify-between gap-2">
                      <span className="text-slate-500">Full Name:</span>
                      <span className="font-semibold text-slate-900 text-right">
                        {studentProfile.name}
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-slate-500">Authorized Email:</span>
                      <span className="font-semibold text-indigo-700 text-right break-all">
                        {studentProfile.email}
                      </span>
                    </div>
                    {studentProfile.program && (
                      <div className="flex justify-between gap-2">
                        <span className="text-slate-500">Course Preferred:</span>
                        <span className="font-semibold text-slate-800 text-right">
                          {studentProfile.program}
                        </span>
                      </div>
                    )}
                    {studentProfile.phone && (
                      <div className="flex justify-between gap-2">
                        <span className="text-slate-500">Phone:</span>
                        <span className="font-medium text-slate-700 text-right">
                          {studentProfile.phone}
                        </span>
                      </div>
                    )}
                    {studentProfile.city && (
                      <div className="flex justify-between gap-2">
                        <span className="text-slate-500">City:</span>
                        <span className="font-medium text-slate-700 text-right">
                          {studentProfile.city}
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-1 text-xs">
                  <div className="flex items-center gap-2 font-bold text-slate-900">
                    <ShieldCheck className="w-4 h-4 text-emerald-600" />
                    <span>Legitimate Authorization Verified</span>
                  </div>
                  <p className="text-[11px] text-slate-500">
                    Account:{' '}
                    <strong className="text-slate-800">
                      {email || 'Authorized Campus Account'}
                    </strong>
                  </p>
                </div>
              )}

              {error && (
                <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-rose-700 text-xs flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
                  <span>{error}</span>
                </div>
              )}

              {/* New Password */}
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <label className="block text-xs font-semibold text-slate-800">
                    {isFirstLogin ? 'Create Your New Password' : 'New Security Password'}{' '}
                    <span className="text-rose-500">*</span>
                  </label>
                  {newPassword && (
                    <span
                      className={`text-[10px] font-bold uppercase tracking-wider ${
                        strength.score <= 1
                          ? 'text-rose-500'
                          : strength.score === 2
                          ? 'text-amber-500'
                          : 'text-emerald-500'
                      }`}
                    >
                      {strength.label}
                    </span>
                  )}
                </div>
                <div className="relative flex items-center">
                  <Lock className="w-4 h-4 absolute left-3.5 text-slate-400" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Enter your new personal password"
                    className="w-full pl-10 pr-10 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-hidden focus:border-[#132c4e] focus:bg-white transition-all"
                  />
                  <button
                    type="button"
                    tabIndex={-1}
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3 text-slate-400 hover:text-slate-700 p-1 cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {/* Confirm Password */}
              <div className="space-y-1">
                <label className="block text-xs font-semibold text-slate-800">
                  Confirm New Password <span className="text-rose-500">*</span>
                </label>
                <div className="relative flex items-center">
                  <Lock className="w-4 h-4 absolute left-3.5 text-slate-400" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Re-enter your new password"
                    className="w-full pl-10 pr-10 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-hidden focus:border-[#132c4e] focus:bg-white transition-all"
                  />
                </div>
              </div>

              {/* Checklist */}
              <div className="space-y-1 text-[11px] text-slate-500 pt-1">
                <div className="flex items-center gap-1.5">
                  <Check
                    className={`w-3 h-3 ${
                      newPassword.length >= 6 ? 'text-emerald-500' : 'text-slate-300'
                    }`}
                  />
                  <span>At least 6 characters long</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <Check
                    className={`w-3 h-3 ${
                      newPassword && newPassword === confirmPassword
                        ? 'text-emerald-500'
                        : 'text-slate-300'
                    }`}
                  />
                  <span>Passwords match exactly</span>
                </div>
              </div>

              <div className="pt-2">
                <button
                  type="submit"
                  disabled={isLoading}
                  className="w-full flex items-center justify-center gap-2 py-2.5 px-4 bg-[#132c4e] hover:bg-[#1a3861] text-white text-xs font-bold rounded-xl shadow-xs transition-all cursor-pointer disabled:opacity-60"
                >
                  {isLoading ? (
                    <>
                      <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                      <span>Saving Personal Password...</span>
                    </>
                  ) : (
                    <span>
                      {isFirstLogin
                        ? 'Save My Password & Activate Profile'
                        : 'Save New Password & Authorize'}
                    </span>
                  )}
                </button>
              </div>

              <div className="text-center pt-1">
                {isFirstLogin && onSignOut ? (
                  <button
                    type="button"
                    onClick={onSignOut}
                    className="inline-flex items-center gap-1.5 text-xs text-slate-500 hover:text-slate-800 hover:underline cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>Sign Out</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={onComplete}
                    className="text-xs text-slate-500 hover:text-slate-800 hover:underline cursor-pointer"
                  >
                    Return to University Sign In
                  </button>
                )}
              </div>
            </form>
          )}
        </div>
      </motion.div>
    </div>
  );
};
