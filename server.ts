import 'dotenv/config';
import crypto from 'crypto';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Type, ThinkingLevel } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is not configured on the server. Please check Settings > Secrets.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

interface ParsedSyllabusTopic {
  unit: string;
  topicName: string;
}

interface SyllabusParseRequestBody {
  syllabusText?: string;
  fileBase64?: string;
  mimeType?: string;
  fileName?: string;
  courseProgram?: string;
  semester?: number | string;
  subjectName?: string;
  weeklyLectureCount?: number;
}

async function callGeminiWithRetry<T>(fn: () => Promise<T>, maxAttempts = 3): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err: unknown) {
      lastError = err;
      const status = (err as { status?: number })?.status;
      // Do not retry client / auth / invalid-model errors
      if (status && status >= 400 && status < 500 && status !== 429) {
        throw err;
      }
      if (attempt < maxAttempts) {
        await new Promise((resolve) => setTimeout(resolve, 600 * attempt));
      }
    }
  }
  throw lastError;
}

async function startServer() {
  const app = express();

  app.use(express.json({ limit: '15mb' }));

  // Health check
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  // Server-side verification for optional first-time designated Admin bootstrap credentials
  app.post('/api/auth/verify-admin-bootstrap', (req, res) => {
    const rawEmail = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const rawPassword = typeof req.body?.password === 'string' ? req.body.password : '';

    const envPasswordByAdmin: Record<string, string | undefined> = {
      'fab.gaurav007@gmail.com': process.env.ADMIN_PRIMARY_PASSWORD,
      'uk143918@gmail.com': process.env.ADMIN_SECONDARY_PASSWORD,
    };

    if (!(rawEmail in envPasswordByAdmin)) {
      res.status(403).json({ configured: false, verified: false });
      return;
    }

    const expectedPassword = (envPasswordByAdmin[rawEmail] || '').trim();
    if (!expectedPassword) {
      res.json({ configured: false, verified: false });
      return;
    }

    const providedDigest = crypto.createHash('sha256').update(rawPassword).digest();
    const expectedDigest = crypto.createHash('sha256').update(expectedPassword).digest();
    const verified = crypto.timingSafeEqual(providedDigest, expectedDigest);

    res.json({ configured: true, verified });
  });

  // Server-side Gemini Syllabus Topic Extraction Endpoint
  app.post('/api/syllabus/parse', async (req, res) => {
    try {
      const body = (req.body || {}) as SyllabusParseRequestBody;
      const syllabusText = (body.syllabusText || '').trim();
      const fileBase64 = (body.fileBase64 || '').trim();
      const mimeType = (body.mimeType || '').trim();
      const fileName = (body.fileName || 'syllabus').trim();
      const courseProgram = (body.courseProgram || '').trim();
      const semester = body.semester ? String(body.semester) : '';
      const subjectName = (body.subjectName || '').trim();
      const weeklyLectureCount = Number(body.weeklyLectureCount) || 0;

      if (!syllabusText && !fileBase64) {
        res.status(400).json({
          error: 'Please upload a syllabus file or provide syllabus text containing units and comma-separated topics.',
        });
        return;
      }

      const ai = getGeminiClient();

      const systemInstruction = [
        'You are an academic curriculum parser for a university ERP Lecture Plan system.',
        'Your task is to analyze an uploaded course syllabus (which may contain Units/Modules and comma-separated values or CSV rows of topics) and extract an ordered list of individual lecture topics.',
        'Rules:',
        '1. Detect every Unit / Module heading (e.g., "Unit 1", "Unit 1: Introduction", "Module II") and attach a clean, concise unit label to each topic belonging to that unit.',
        '2. Split all comma-separated values (CSV), semicolon-separated phrases, or bullet items into distinct, well-formatted individual lecture topics.',
        '3. Ignore CSV column headers (like "Unit, Topics"), metadata headers (credits, textbooks, reference books, course outcomes), or empty items.',
        '4. Preserve the exact academic sequence from Unit 1 through the final unit.',
        '5. Clean up extra punctuation, numbering artifacts, and whitespace so every topicName is concise, clear, and ready for a faculty lecture plan table.',
        '6. Return ONLY valid JSON matching the requested schema.',
      ].join('\n');

      const contextLines = [
        `Uploaded file: ${fileName}`,
        courseProgram ? `Course / Program: ${courseProgram}` : '',
        semester ? `Semester: ${semester}` : '',
        subjectName ? `Subject: ${subjectName}` : '',
        weeklyLectureCount > 0
          ? `Faculty has ${weeklyLectureCount} timetable lecture slot(s) per week for this subject.`
          : '',
      ]
        .filter(Boolean)
        .join('\n');

      const userPrompt = [
        contextLines,
        '',
        'Extract all units and comma-separated lecture topics in exact teaching order from the syllabus provided.',
        syllabusText ? `\n--- SYLLABUS CONTENT ---\n${syllabusText}` : '',
      ].join('\n');

      const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];
      if (fileBase64 && mimeType) {
        parts.push({
          inlineData: {
            mimeType,
            data: fileBase64,
          },
        });
      }
      parts.push({ text: userPrompt });

      const response = await callGeminiWithRetry(() =>
        ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: { parts },
          config: {
            systemInstruction,
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                detectedSubject: {
                  type: Type.STRING,
                  description: 'Course/subject title detected from the syllabus if present, otherwise empty string.',
                },
                topics: {
                  type: Type.ARRAY,
                  description: 'Ordered list of lecture topics extracted from the syllabus.',
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      unit: {
                        type: Type.STRING,
                        description: 'Unit or module label, e.g. "Unit 1: Neural Networks" or "Unit 1".',
                      },
                      topicName: {
                        type: Type.STRING,
                        description: 'Clean individual lecture topic name.',
                      },
                    },
                    required: ['unit', 'topicName'],
                  },
                },
              },
              required: ['topics'],
            },
          },
        })
      );

      const rawText = (response.text ?? '').trim();
      if (!rawText) {
        res.status(502).json({ error: 'The AI model returned an empty response. Please try again.' });
        return;
      }

      const parsed = JSON.parse(rawText) as {
        detectedSubject?: string;
        topics?: ParsedSyllabusTopic[];
      };

      const cleanedTopics = (Array.isArray(parsed.topics) ? parsed.topics : [])
        .map((item) => ({
          unit: String(item?.unit || 'Unit 1').trim(),
          topicName: String(item?.topicName || '').trim(),
        }))
        .filter((item) => item.topicName.length > 0);

      if (cleanedTopics.length === 0) {
        res.status(422).json({
          error: 'No lecture topics could be detected in the uploaded syllabus. Please check the file content and try again.',
        });
        return;
      }

      res.json({
        detectedSubject: parsed.detectedSubject || '',
        topics: cleanedTopics,
      });
    } catch (err: unknown) {
      const errorObj = err as { status?: number; message?: string };
      const status = typeof errorObj?.status === 'number' ? errorObj.status : 500;
      const message = errorObj?.message || 'Failed to analyze syllabus with AI model.';
      console.error('[Syllabus Parse API Error]:', err);
      res.status(status >= 400 && status < 600 ? status : 500).json({ error: message });
    }
  });

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`OmniCampus ERP server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
