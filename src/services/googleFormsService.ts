import {
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  User,
} from 'firebase/auth';
import {
  workspaceAuth,
  workspaceErpAuth,
  browserPopupRedirectResolver,
  getOrderedWorkspaceAuthCandidates,
  pinWorkspaceAuthKind,
} from '../lib/firebase';
import {
  formatCrossBrowserAuthError,
  getFirebaseAuthErrorCode,
} from '../utils/authHelpers';
import {
  AdmissionFormConfig,
  AdmissionFormFieldQuestionIds,
} from '../types';

export const GOOGLE_FORMS_SCOPES = [
  'https://www.googleapis.com/auth/drive',
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/drive.readonly',
  'https://www.googleapis.com/auth/forms.body',
  'https://www.googleapis.com/auth/forms.body.readonly',
  'https://www.googleapis.com/auth/forms.responses.readonly',
  'https://www.googleapis.com/auth/gmail.send',
];

const formsAuthProvider = new GoogleAuthProvider();
GOOGLE_FORMS_SCOPES.forEach((scope) => {
  formsAuthProvider.addScope(scope);
});
formsAuthProvider.setCustomParameters({
  prompt: 'consent',
});

// In-memory only OAuth access token cache with expiry tracking (never stored in localStorage/sessionStorage)
const ACCESS_TOKEN_TTL_MS = 50 * 60 * 1000; // Refresh proactively before Google's 60-min OAuth token expiry
let cachedAccessToken: string | null = null;
let cachedAccessTokenExpiresAt = 0;
let inFlightSignInPromise: Promise<{ user: User; accessToken: string }> | null = null;

function mapWorkspaceAuthError(err: unknown): Error {
  return new Error(formatCrossBrowserAuthError(err, 'workspace'));
}

export const initGoogleFormsAuth = (
  onAuthSuccess?: (user: User, token: string) => void,
  onAuthFailure?: () => void
) => {
  const uniqueAuths =
    workspaceAuth === workspaceErpAuth ? [workspaceAuth] : [workspaceAuth, workspaceErpAuth];

  const handleState = () => {
    const validToken = getGoogleFormsAccessToken();
    const activeUser = uniqueAuths.map((a) => a.currentUser).find(Boolean) || null;
    if (activeUser && validToken) {
      onAuthSuccess?.(activeUser, validToken);
    } else if (!inFlightSignInPromise) {
      if (!validToken) {
        cachedAccessToken = null;
        cachedAccessTokenExpiresAt = 0;
      }
      onAuthFailure?.();
    }
  };

  const unsubscribers = uniqueAuths.map((authInstance) =>
    onAuthStateChanged(authInstance, () => handleState())
  );

  return () => {
    unsubscribers.forEach((unsub) => unsub());
  };
};

export const signInGoogleForms = async (): Promise<{
  user: User;
  accessToken: string;
}> => {
  if (inFlightSignInPromise) {
    return inFlightSignInPromise;
  }

  // Pick candidates synchronously inside the click handler so the first popup preserves user gesture
  const candidates = getOrderedWorkspaceAuthCandidates();

  inFlightSignInPromise = (async () => {
    try {
      let lastError: unknown = null;

      for (let i = 0; i < candidates.length; i++) {
        const candidate = candidates[i];
        try {
          const result = await signInWithPopup(
            candidate.authInstance,
            formsAuthProvider,
            browserPopupRedirectResolver
          );
          const credential = GoogleAuthProvider.credentialFromResult(result);
          if (!credential?.accessToken) {
            throw new Error('Unable to obtain Google access token. Please try signing in again.');
          }
          pinWorkspaceAuthKind(candidate.kind);
          cachedAccessToken = credential.accessToken;
          cachedAccessTokenExpiresAt = Date.now() + ACCESS_TOKEN_TTL_MS;
          return {
            user: result.user,
            accessToken: cachedAccessToken,
          };
        } catch (err) {
          lastError = err;
          const code = getFirebaseAuthErrorCode(err);
          const canFallback =
            i < candidates.length - 1 &&
            (code === 'auth/unauthorized-domain' ||
              code === 'auth/operation-not-allowed' ||
              code === 'auth/invalid-api-key');

          if (canFallback) {
            // Switch immediately to the alternate Firebase project where this host is authorized
            pinWorkspaceAuthKind(candidates[i + 1].kind);
            continue;
          }
          throw err;
        }
      }

      throw lastError || new Error('Unable to authenticate with Google.');
    } catch (err) {
      throw mapWorkspaceAuthError(err);
    } finally {
      inFlightSignInPromise = null;
    }
  })();

  return inFlightSignInPromise;
};

export const getGoogleFormsAccessToken = (): string | null => {
  if (!cachedAccessToken) return null;
  if (Date.now() >= cachedAccessTokenExpiresAt) {
    cachedAccessToken = null;
    cachedAccessTokenExpiresAt = 0;
    return null;
  }
  return cachedAccessToken;
};

export const clearGoogleFormsAccessToken = () => {
  cachedAccessToken = null;
  cachedAccessTokenExpiresAt = 0;
};

export interface ParsedFormSubmission {
  responseId: string;
  candidateName: string;
  email: string;
  phone: string;
  address: string;
  city: string;
  coursePreferred: string;
  submittedAt: string;
}

const DEFAULT_COURSE_OPTIONS = [
  'B.Tech in Computer Science & AI',
  'B.Tech in Electronics & Robotics',
  'B.Tech in Mechanical & Aerospace',
  'B.Tech in Biomedical Engineering',
  'B.Sc in Data Science & Analytics',
  'MBA in Technology Management',
  'M.Tech in Artificial Intelligence',
];

const FORMS_API_BASE = 'https://forms.googleapis.com/v1/forms';

async function parseGoogleApiError(res: Response, fallback: string): Promise<string> {
  try {
    const json = await res.json();
    const message = json?.error?.message;
    if (res.status === 401 || res.status === 403) {
      const lowerMsg = String(message || '').toLowerCase();
      if (
        res.status === 401 ||
        lowerMsg.includes('credential') ||
        lowerMsg.includes('token') ||
        lowerMsg.includes('unauthenticated') ||
        lowerMsg.includes('insufficient') ||
        lowerMsg.includes('scope')
      ) {
        clearGoogleFormsAccessToken();
      }
      return message || 'Google session expired or permission was denied. Please sign in with Google again.';
    }
    return message || fallback;
  } catch {
    if (res.status === 401) {
      clearGoogleFormsAccessToken();
    }
    return fallback;
  }
}

export function extractFormIdFromInput(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  // Match /forms/d/<ID>/edit or /forms/d/<ID>
  const directMatch = trimmed.match(/\/forms\/d\/([a-zA-Z0-9_-]{10,})/);
  if (directMatch && directMatch[1] !== 'e') {
    return directMatch[1];
  }

  // Raw Google Form ID (alphanumeric, dashes, underscores)
  if (/^[a-zA-Z0-9_-]{15,120}$/.test(trimmed)) {
    return trimmed;
  }

  return null;
}

function detectFieldQuestionIds(items: any[]): AdmissionFormFieldQuestionIds {
  const mapping: AdmissionFormFieldQuestionIds = {};
  if (!Array.isArray(items)) return mapping;

  const questionEntries: Array<{ questionId: string; title: string }> = [];

  for (const item of items) {
    const questionId: string | undefined = item?.questionItem?.question?.questionId;
    const title = String(item?.title || '').toLowerCase().trim();
    if (!questionId) continue;
    questionEntries.push({ questionId, title });

    if (
      !mapping.name &&
      (title === 'name' ||
        title.includes('full name') ||
        title.includes('student name') ||
        title.includes('applicant name') ||
        title.includes('candidate name') ||
        title.includes('your name'))
    ) {
      mapping.name = questionId;
    } else if (!mapping.email && (title.includes('email') || title.includes('e-mail'))) {
      mapping.email = questionId;
    } else if (
      !mapping.phone &&
      (title.includes('phone') ||
        title.includes('mobile') ||
        title.includes('contact') ||
        title.includes('whatsapp') ||
        title.includes('number'))
    ) {
      mapping.phone = questionId;
    } else if (!mapping.address && (title.includes('address') || title.includes('street'))) {
      mapping.address = questionId;
    } else if (!mapping.city && (title.includes('city') || title.includes('town') || title.includes('location'))) {
      mapping.city = questionId;
    } else if (
      !mapping.coursePreferred &&
      (title.includes('course') ||
        title.includes('program') ||
        title.includes('branch') ||
        title.includes('department') ||
        title.includes('stream') ||
        title.includes('degree'))
    ) {
      mapping.coursePreferred = questionId;
    }
  }

  // Positional fallback for standard 6-question registration forms if any header was renamed
  if (questionEntries.length >= 6) {
    if (!mapping.name) mapping.name = questionEntries[0].questionId;
    if (!mapping.email) mapping.email = questionEntries[1].questionId;
    if (!mapping.phone) mapping.phone = questionEntries[2].questionId;
    if (!mapping.address) mapping.address = questionEntries[3].questionId;
    if (!mapping.city) mapping.city = questionEntries[4].questionId;
    if (!mapping.coursePreferred) mapping.coursePreferred = questionEntries[5].questionId;
  }

  return mapping;
}

export async function createStudentRegistrationForm(
  accessToken: string,
  extraCourses: string[] = [],
  createdByEmail?: string
): Promise<AdmissionFormConfig> {
  const courseList = Array.from(
    new Set(
      [...DEFAULT_COURSE_OPTIONS, ...extraCourses.map((c) => c.trim()).filter(Boolean)]
    )
  ).slice(0, 20);

  // 1. Create empty Google Form
  const createRes = await fetch(FORMS_API_BASE, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      info: {
        title: 'Student Admission Registration Form',
        documentTitle: 'OmniCampus Student Admission Registration Form',
      },
    }),
  });

  if (!createRes.ok) {
    throw new Error(await parseGoogleApiError(createRes, 'Failed to create Google Form.'));
  }

  const createdForm = await createRes.json();
  const formId: string = createdForm.formId;
  if (!formId) {
    throw new Error('Google Forms API did not return a form ID.');
  }

  const safeFormId = encodeURIComponent(formId.trim());

  // 2. Add description and the 6 required registration fields
  const batchUpdateBody = {
    includeFormInResponse: true,
    requests: [
      {
        updateFormInfo: {
          info: {
            description:
              'Complete this registration form to apply for admission. Your application will be received directly by the Admissions Office.',
          },
          updateMask: 'description',
        },
      },
      {
        createItem: {
          item: {
            title: 'Name',
            description: 'Enter your full legal name',
            questionItem: {
              question: {
                required: true,
                textQuestion: { paragraph: false },
              },
            },
          },
          location: { index: 0 },
        },
      },
      {
        createItem: {
          item: {
            title: 'Email',
            description: 'Enter your active email address',
            questionItem: {
              question: {
                required: true,
                textQuestion: { paragraph: false },
              },
            },
          },
          location: { index: 1 },
        },
      },
      {
        createItem: {
          item: {
            title: 'Phone Number',
            description: 'Enter your mobile or contact phone number',
            questionItem: {
              question: {
                required: true,
                textQuestion: { paragraph: false },
              },
            },
          },
          location: { index: 2 },
        },
      },
      {
        createItem: {
          item: {
            title: 'Address',
            description: 'Enter your complete residential street address',
            questionItem: {
              question: {
                required: true,
                textQuestion: { paragraph: true },
              },
            },
          },
          location: { index: 3 },
        },
      },
      {
        createItem: {
          item: {
            title: 'City',
            description: 'Enter your city of residence',
            questionItem: {
              question: {
                required: true,
                textQuestion: { paragraph: false },
              },
            },
          },
          location: { index: 4 },
        },
      },
      {
        createItem: {
          item: {
            title: 'Course Preferred',
            description: 'Select your preferred academic course / program',
            questionItem: {
              question: {
                required: true,
                choiceQuestion: {
                  type: 'DROP_DOWN',
                  options: courseList.map((value) => ({ value })),
                  shuffle: false,
                },
              },
            },
          },
          location: { index: 5 },
        },
      },
    ],
  };

  const updateRes = await fetch(`${FORMS_API_BASE}/${safeFormId}:batchUpdate`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(batchUpdateBody),
  });

  if (!updateRes.ok) {
    throw new Error(
      await parseGoogleApiError(updateRes, 'Google Form was created, but adding registration fields failed.')
    );
  }

  const updatedPayload = await updateRes.json();
  let formMeta = updatedPayload.form || createdForm;

  // 3. Publish the form so students scanning the QR code can submit responses immediately
  try {
    await fetch(`${FORMS_API_BASE}/${safeFormId}:setPublishSettings`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        publishSettings: {
          publishState: {
            isPublished: true,
            isAcceptingResponses: true,
          },
        },
      }),
    });

    // Re-fetch form to ensure responderUri reflects published state
    const refetchRes = await fetch(`${FORMS_API_BASE}/${safeFormId}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (refetchRes.ok) {
      formMeta = await refetchRes.json();
    }
  } catch {
    // Some accounts publish forms automatically on creation; proceed with formMeta
  }

  const now = new Date().toISOString();
  const fieldQuestionIds = detectFieldQuestionIds(formMeta.items || []);
  const responderUri: string =
    formMeta.responderUri || `https://docs.google.com/forms/d/${formId}/viewform`;

  return {
    id: 'student_registration_form',
    formId,
    title: formMeta.info?.title || 'Student Admission Registration Form',
    responderUri,
    editUri: `https://docs.google.com/forms/d/${formId}/edit`,
    createdAt: now,
    updatedAt: now,
    createdByEmail,
    totalSyncedResponses: 0,
    fieldQuestionIds,
  };
}

export async function linkExistingGoogleForm(
  accessToken: string,
  formIdOrUrl: string,
  linkedByEmail?: string
): Promise<AdmissionFormConfig> {
  const formId = extractFormIdFromInput(formIdOrUrl);
  if (!formId) {
    throw new Error(
      'Please enter a valid Google Form edit URL (e.g., https://docs.google.com/forms/d/.../edit) or Form ID.'
    );
  }

  const safeFormId = encodeURIComponent(formId.trim());
  const res = await fetch(`${FORMS_API_BASE}/${safeFormId}`, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (!res.ok) {
    throw new Error(
      await parseGoogleApiError(res, 'Unable to read this Google Form. Make sure you have access to it.')
    );
  }

  const formMeta = await res.json();
  const now = new Date().toISOString();
  const fieldQuestionIds = detectFieldQuestionIds(formMeta.items || []);
  const responderUri: string =
    formMeta.responderUri || `https://docs.google.com/forms/d/${formId}/viewform`;

  return {
    id: 'student_registration_form',
    formId,
    title: formMeta.info?.title || 'Student Admission Registration Form',
    responderUri,
    editUri: `https://docs.google.com/forms/d/${formId}/edit`,
    createdAt: now,
    updatedAt: now,
    createdByEmail: linkedByEmail,
    totalSyncedResponses: 0,
    fieldQuestionIds,
  };
}

function getAnswerText(answers: Record<string, any> | undefined, questionId?: string): string {
  if (!answers || !questionId) return '';
  const entry = answers[questionId];
  const values: Array<{ value?: string }> | undefined = entry?.textAnswers?.answers;
  if (!Array.isArray(values) || values.length === 0) return '';
  return values
    .map((v) => String(v?.value || '').trim())
    .filter(Boolean)
    .join(', ');
}

export async function fetchGoogleFormResponses(
  accessToken: string,
  formConfig: AdmissionFormConfig
): Promise<{
  submissions: ParsedFormSubmission[];
  updatedFieldQuestionIds: AdmissionFormFieldQuestionIds;
}> {
  const safeFormId = encodeURIComponent(formConfig.formId.trim());
  let fieldQuestionIds = formConfig.fieldQuestionIds || {};

  // Refresh question ID mapping if any key is missing
  if (
    !fieldQuestionIds.name ||
    !fieldQuestionIds.email ||
    !fieldQuestionIds.phone ||
    !fieldQuestionIds.address ||
    !fieldQuestionIds.city ||
    !fieldQuestionIds.coursePreferred
  ) {
    const metaRes = await fetch(`${FORMS_API_BASE}/${safeFormId}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (metaRes.ok) {
      const formMeta = await metaRes.json();
      fieldQuestionIds = {
        ...fieldQuestionIds,
        ...detectFieldQuestionIds(formMeta.items || []),
      };
    }
  }

  const res = await fetch(`${FORMS_API_BASE}/${safeFormId}/responses`, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (!res.ok) {
    throw new Error(
      await parseGoogleApiError(res, 'Failed to fetch responses from Google Forms.')
    );
  }

  const data = await res.json();
  const responses: any[] = Array.isArray(data.responses) ? data.responses : [];

  const submissions: ParsedFormSubmission[] = responses
    .map((resp) => {
      const answers = resp.answers || {};
      const responseId = String(resp.responseId || '').trim();
      const candidateName = getAnswerText(answers, fieldQuestionIds.name);
      const email =
        getAnswerText(answers, fieldQuestionIds.email) ||
        String(resp.respondentEmail || '').trim();
      const phone = getAnswerText(answers, fieldQuestionIds.phone);
      const address = getAnswerText(answers, fieldQuestionIds.address);
      const city = getAnswerText(answers, fieldQuestionIds.city);
      const coursePreferred = getAnswerText(answers, fieldQuestionIds.coursePreferred);
      const submittedAt = String(
        resp.lastSubmittedTime || resp.createTime || new Date().toISOString()
      );

      return {
        responseId,
        candidateName: candidateName || 'Unnamed Applicant',
        email: email || '',
        phone: phone || 'Not provided',
        address: address || 'Not provided',
        city: city || 'Not provided',
        coursePreferred: coursePreferred || 'General Admission',
        submittedAt,
      };
    })
    .filter((s) => Boolean(s.responseId));

  // Sort newest first
  submissions.sort(
    (a, b) => new Date(b.submittedAt).getTime() - new Date(a.submittedAt).getTime()
  );

  return {
    submissions,
    updatedFieldQuestionIds: fieldQuestionIds,
  };
}

function sanitizeHeaderValue(value: string): string {
  return String(value || '').replace(/[\r\n]+/g, ' ').trim();
}

function escapeHtml(value: string): string {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function encodeBase64UrlUtf8(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export interface StudentRegistrationEmailPayload {
  toEmail: string;
  studentName: string;
  enrollmentNo: string;
  coursePreferred: string;
  phone?: string;
  address?: string;
  city?: string;
  tempPassword?: string;
  accountAlreadyExisted?: boolean;
  portalUrl: string;
}

/**
 * Sends a formal "Registration Successful" email with unique one-time login credentials
 * directly to the student's registered email address via the Gmail API.
 */
export async function sendStudentRegistrationEmail(
  accessToken: string,
  payload: StudentRegistrationEmailPayload
): Promise<{ messageId: string }> {
  const cleanTo = sanitizeHeaderValue(payload.toEmail).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanTo)) {
    throw new Error(`Invalid student email address: "${payload.toEmail}"`);
  }

  const subject = sanitizeHeaderValue(
    `Registration Successful — Welcome to OmniCampus (${payload.enrollmentNo})`
  );

  const safeName = escapeHtml(payload.studentName);
  const safeEmail = escapeHtml(cleanTo);
  const safeEnrollment = escapeHtml(payload.enrollmentNo);
  const safeCourse = escapeHtml(payload.coursePreferred);
  const safePhone = escapeHtml(payload.phone || 'Not provided');
  const safeCity = escapeHtml(payload.city || 'Not provided');
  const safeAddress = escapeHtml(payload.address || 'Not provided');
  const safePortalUrl = escapeHtml(payload.portalUrl);

  const credentialsBlock = payload.accountAlreadyExisted
    ? `
      <div style="background:#f8fafc;border:1px solid #cbd5e1;border-left:4px solid #4f46e5;border-radius:8px;padding:16px;margin:20px 0;">
        <p style="margin:0 0 8px 0;font-weight:700;color:#0f172a;font-size:14px;">Authorized Student Portal Login</p>
        <p style="margin:4px 0;font-size:13px;color:#334155;"><strong>Authorized Email:</strong> ${safeEmail}</p>
        <p style="margin:8px 0 0 0;font-size:12px;color:#475569;">An account already exists with this email address. Please sign in with your existing password (or use "Forgot Password" on the sign-in screen to set a new password). Your student profile has been linked to this email.</p>
      </div>
    `
    : `
      <div style="background:#f8fafc;border:1px solid #cbd5e1;border-left:4px solid #4f46e5;border-radius:8px;padding:16px;margin:20px 0;">
        <p style="margin:0 0 10px 0;font-weight:700;color:#0f172a;font-size:14px;">Your Student Portal Login Credentials</p>
        <p style="margin:4px 0;font-size:13px;color:#334155;"><strong>Authorized Email (Only this email can log in):</strong> ${safeEmail}</p>
        <p style="margin:8px 0;font-size:13px;color:#334155;"><strong>Temporary Login Password:</strong>
          <span style="display:inline-block;background:#eef2ff;color:#3730a3;font-family:monospace;font-size:15px;font-weight:700;padding:4px 10px;border-radius:6px;letter-spacing:0.5px;border:1px solid #c7d2fe;">${escapeHtml(payload.tempPassword || '')}</span>
        </p>
        <p style="margin:10px 0 0 0;font-size:12px;color:#475569;">
          When you sign in for the first time using the email and temporary password above, your Student Profile will be automatically ready and you will be prompted to create your own new personal password.
        </p>
      </div>
    `;

  const htmlBody = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:24px;background:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1e293b;">
  <div style="max-width:600px;margin:0 auto;background:#ffffff;border-radius:14px;border:1px solid #e2e8f0;overflow:hidden;">
    <div style="background:#132c4e;padding:24px 28px;color:#ffffff;">
      <p style="margin:0;font-size:11px;text-transform:uppercase;letter-spacing:1px;color:#93c5fd;font-weight:700;">OmniCampus University ERP • Admissions Office</p>
      <h1 style="margin:6px 0 0 0;font-size:20px;font-weight:700;">Registration Successful!</h1>
    </div>
    <div style="padding:28px;font-size:14px;line-height:1.6;">
      <p style="margin:0 0 14px 0;">Dear <strong>${safeName}</strong>,</p>
      <p style="margin:0 0 16px 0;">
        Your student admission registration has been received and saved by the Admissions Office. Your Student Profile has been created with the details submitted in your registration form.
      </p>

      ${credentialsBlock}

      <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:14px 16px;margin:18px 0;font-size:12.5px;">
        <p style="margin:0 0 8px 0;font-weight:700;color:#0f172a;">Registered Profile Summary</p>
        <p style="margin:3px 0;"><strong>Enrollment No:</strong> ${safeEnrollment}</p>
        <p style="margin:3px 0;"><strong>Name:</strong> ${safeName}</p>
        <p style="margin:3px 0;"><strong>Registered Email:</strong> ${safeEmail}</p>
        <p style="margin:3px 0;"><strong>Phone:</strong> ${safePhone}</p>
        <p style="margin:3px 0;"><strong>Course Preferred:</strong> ${safeCourse}</p>
        <p style="margin:3px 0;"><strong>City:</strong> ${safeCity}</p>
        <p style="margin:3px 0;"><strong>Address:</strong> ${safeAddress}</p>
      </div>

      <div style="text-align:center;margin:24px 0;">
        <a href="${safePortalUrl}" target="_blank" rel="noopener noreferrer" style="display:inline-block;background:#4f46e5;color:#ffffff;text-decoration:none;font-weight:700;font-size:13px;padding:12px 24px;border-radius:8px;">
          Sign In to Student Portal
        </a>
      </div>

      <p style="margin:0;font-size:12px;color:#64748b;">
        Portal URL: <a href="${safePortalUrl}" style="color:#4f46e5;">${safePortalUrl}</a><br/>
        For security, please change your temporary password immediately upon signing in.
      </p>
    </div>
    <div style="background:#f8fafc;padding:16px 28px;border-top:1px solid #e2e8f0;font-size:11px;color:#94a3b8;text-align:center;">
      OmniCampus University ERP • Admissions &amp; Student Onboarding
    </div>
  </div>
</body>
</html>`;

  const encodeBase64StandardUtf8 = (input: string): string => {
    const bytes = new TextEncoder().encode(input);
    let binary = '';
    for (let i = 0; i < bytes.length; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary);
  };

  const rawMime = [
    `To: ${cleanTo}`,
    `Subject: =?UTF-8?B?${encodeBase64StandardUtf8(subject)}?=`,
    'MIME-Version: 1.0',
    'Content-Type: text/html; charset="UTF-8"',
    '',
    htmlBody,
  ].join('\r\n');

  const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      raw: encodeBase64UrlUtf8(rawMime),
    }),
  });

  if (!res.ok) {
    throw new Error(
      await parseGoogleApiError(
        res,
        'Failed to send registration confirmation email via Gmail.'
      )
    );
  }

  const data = await res.json();
  return { messageId: String(data.id || '') };
}
