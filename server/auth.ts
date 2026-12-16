import fs from 'node:fs';
import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';
import { cert, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';

export interface VerifiedAuthUser {
  uid: string;
  email: string | null;
  emailVerified: boolean;
  name: string;
}

export interface AuthenticatedRequest extends Request {
  authUser?: VerifiedAuthUser;
}

export type TokenVerifier = (idToken: string) => Promise<VerifiedAuthUser>;

let cachedAdminApp: App | null = null;
let adminInitError: string | null = null;

function readFallbackProjectId(): string | undefined {
  try {
    const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(cfgPath)) {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as { projectId?: string };
      return parsed.projectId;
    }
  } catch {
    // ignore
  }
  return undefined;
}

export function getFirebaseAdminStatus(): {
  initialized: boolean;
  hasServiceAccount: boolean;
  projectId: string | null;
  error: string | null;
} {
  const projectId =
    process.env.FIREBASE_PROJECT_ID?.trim() || readFallbackProjectId() || null;
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL?.trim();
  const privateKeyRaw = process.env.FIREBASE_PRIVATE_KEY;
  const hasServiceAccount = Boolean(projectId && clientEmail && privateKeyRaw);
  return {
    initialized: Boolean(cachedAdminApp),
    hasServiceAccount,
    projectId,
    error: adminInitError,
  };
}

export function initializeFirebaseAdmin(): App | null {
  if (cachedAdminApp) return cachedAdminApp;
  const existing = getApps();
  if (existing.length > 0) {
    cachedAdminApp = existing[0];
    return cachedAdminApp;
  }

  const projectId = process.env.FIREBASE_PROJECT_ID?.trim() || readFallbackProjectId();
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL?.trim();
  const privateKeyRaw = process.env.FIREBASE_PRIVATE_KEY?.trim();

  try {
    if (projectId && clientEmail && privateKeyRaw) {
      const privateKey = privateKeyRaw.replace(/\\n/g, '\n');
      cachedAdminApp = initializeApp({
        credential: cert({
          projectId,
          clientEmail,
          privateKey,
        }),
        projectId,
      });
      adminInitError = null;
      return cachedAdminApp;
    }

    if (process.env.GOOGLE_APPLICATION_CREDENTIALS && projectId) {
      cachedAdminApp = initializeApp({ projectId });
      adminInitError = null;
      return cachedAdminApp;
    }

    if (projectId && process.env.NODE_ENV !== 'production') {
      // Allows ID token signature verification against Google public certs in non-production preview
      cachedAdminApp = initializeApp({ projectId });
      adminInitError = null;
      return cachedAdminApp;
    }

    adminInitError =
      'Firebase Admin credentials (FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY) are not configured.';
    return null;
  } catch (err) {
    adminInitError = err instanceof Error ? err.message : 'Failed to initialize Firebase Admin SDK.';
    return null;
  }
}

export async function verifyFirebaseIdToken(idToken: string): Promise<VerifiedAuthUser> {
  const token = idToken.trim();
  if (!token || token.length < 20 || token.length > 8192) {
    throw new Error('Malformed Firebase ID token.');
  }

  const app = initializeFirebaseAdmin();
  if (!app) {
    throw new Error(
      adminInitError || 'Firebase Admin SDK is not configured on the server.'
    );
  }

  const decoded: DecodedIdToken = await getAuth(app).verifyIdToken(token, true);
  return {
    uid: decoded.uid,
    email: decoded.email ? decoded.email.toLowerCase() : null,
    emailVerified: Boolean(decoded.email_verified),
    name:
      (typeof decoded.name === 'string' && decoded.name.trim()) ||
      (decoded.email ? decoded.email.split('@')[0] : 'SI-Tutor User'),
  };
}

export function extractBearerToken(headerValue: string | undefined): string | null {
  if (!headerValue) return null;
  const match = headerValue.match(/^Bearer\s+(.+)$/i);
  return match && match[1] ? match[1].trim() : null;
}

export function getAdminEmailAllowList(): string[] {
  return (process.env.SI_TUTOR_ADMIN_EMAILS || '')
    .split(',')
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => entry.includes('@'));
}

export function isVerifiedAdminUser(user: VerifiedAuthUser | undefined): boolean {
  if (!user || !user.email || !user.emailVerified) return false;
  const allowList = getAdminEmailAllowList();
  // Fail-closed: if SI_TUTOR_ADMIN_EMAILS is empty or missing, deny admin access by default.
  if (allowList.length === 0) return false;
  return allowList.includes(user.email.toLowerCase());
}

export function createRequireAuthMiddleware(
  verifier: TokenVerifier = verifyFirebaseIdToken
) {
  return async function requireAuth(
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction
  ) {
    const token = extractBearerToken(req.header('authorization'));
    if (!token) {
      return res.status(401).json({
        error: 'Authentication required. Sign in with Firebase to continue.',
      });
    }
    try {
      const verified = await verifier(token);
      req.authUser = verified;
      return next();
    } catch {
      return res.status(401).json({
        error: 'Invalid or expired authentication token.',
      });
    }
  };
}

export function createRequireAdminMiddleware(
  verifier: TokenVerifier = verifyFirebaseIdToken
) {
  const authMiddleware = createRequireAuthMiddleware(verifier);
  return async function requireAdmin(
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction
  ) {
    await authMiddleware(req, res, () => {
      if (!isVerifiedAdminUser(req.authUser)) {
        return res.status(403).json({
          error:
            'Administrator access denied. Ensure your verified email is listed in SI_TUTOR_ADMIN_EMAILS.',
        });
      }
      return next();
    });
  };
}
