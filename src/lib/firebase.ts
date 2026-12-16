import { initializeApp, getApps } from 'firebase/app';
import {
  createUserWithEmailAndPassword,
  getAuth,
  GoogleAuthProvider,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  type User,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import defaultFirebaseConfig from '../../firebase-applet-config.json';
import type { LearnerProfile } from '../shared/types';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

const usingCustomFirebaseEnv = Boolean(
  import.meta.env.VITE_FIREBASE_API_KEY && import.meta.env.VITE_FIREBASE_PROJECT_ID
);

const resolvedFirebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || defaultFirebaseConfig.apiKey,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || defaultFirebaseConfig.authDomain,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || defaultFirebaseConfig.projectId,
  storageBucket:
    import.meta.env.VITE_FIREBASE_STORAGE_BUCKET ||
    (usingCustomFirebaseEnv
      ? undefined
      : (defaultFirebaseConfig as { storageBucket?: string }).storageBucket),
  messagingSenderId:
    import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID ||
    (usingCustomFirebaseEnv
      ? undefined
      : (defaultFirebaseConfig as { messagingSenderId?: string }).messagingSenderId),
  appId: import.meta.env.VITE_FIREBASE_APP_ID || defaultFirebaseConfig.appId,
  firestoreDatabaseId:
    import.meta.env.VITE_FIREBASE_FIRESTORE_DATABASE_ID ||
    (usingCustomFirebaseEnv ? undefined : defaultFirebaseConfig.firestoreDatabaseId),
};

const app = getApps().length ? getApps()[0] : initializeApp(resolvedFirebaseConfig);
export const db = resolvedFirebaseConfig.firestoreDatabaseId
  ? getFirestore(app, resolvedFirebaseConfig.firestoreDatabaseId)
  : getFirestore(app);
export const auth = getAuth(app);

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
void testConnection();

export async function getCurrentIdToken(forceRefresh = false): Promise<string | null> {
  if (!auth.currentUser) return null;
  try {
    return await auth.currentUser.getIdToken(forceRefresh);
  } catch {
    return null;
  }
}

export async function signInWithGoogle(): Promise<User> {
  const provider = new GoogleAuthProvider();
  const result = await signInWithPopup(auth, provider);
  return result.user;
}

export async function signInWithEmail(email: string, password: string): Promise<User> {
  const result = await signInWithEmailAndPassword(auth, email.trim(), password);
  return result.user;
}

export async function registerWithEmail(
  email: string,
  password: string,
  displayName: string
): Promise<User> {
  const result = await createUserWithEmailAndPassword(auth, email.trim(), password);
  if (displayName.trim()) {
    await updateProfile(result.user, { displayName: displayName.trim().slice(0, 80) });
  }
  return result.user;
}

export async function signOutUser(): Promise<void> {
  await signOut(auth);
}

export async function loadUserProfile(uid: string): Promise<LearnerProfile | null> {
  const docPath = `users/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'users', uid));
    if (!snap.exists()) return null;
    const data = snap.data();
    return {
      uid: String(data.uid || uid),
      displayName: String(data.displayName || 'Learner'),
      audience: data.audience,
      experienceLevel: data.experienceLevel,
      goals: String(data.goals || ''),
      subjects: Array.isArray(data.subjects) ? data.subjects.map(String) : [],
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, docPath);
  }
}

export async function saveUserProfile(profile: LearnerProfile): Promise<void> {
  if (!auth.currentUser || auth.currentUser.uid !== profile.uid) return;
  const docPath = `users/${profile.uid}`;
  try {
    const existing = await getDoc(doc(db, 'users', profile.uid));
    const sanitizedSubjects = profile.subjects.slice(0, 15).map((s) => s.slice(0, 80));
    if (!existing.exists()) {
      await setDoc(doc(db, 'users', profile.uid), {
        uid: profile.uid,
        displayName: profile.displayName.slice(0, 120) || 'Learner',
        audience: profile.audience,
        experienceLevel: profile.experienceLevel,
        goals: profile.goals.slice(0, 500),
        subjects: sanitizedSubjects,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(
        doc(db, 'users', profile.uid),
        {
          displayName: profile.displayName.slice(0, 120) || 'Learner',
          audience: profile.audience,
          experienceLevel: profile.experienceLevel,
          goals: profile.goals.slice(0, 500),
          subjects: sanitizedSubjects,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, docPath);
  }
}

export interface SavedSessionSummary {
  id: string;
  ownerId: string;
  mode: 'personal' | 'classroom_small' | 'classroom_large' | 'academy';
  title: string;
  topic: string;
  audience: string;
  summary: string;
  conceptProgress: number;
  attendanceCount: number;
  createdAt?: string;
}

export async function saveTeachingSessionRecord(
  record: SavedSessionSummary
): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid || record.ownerId !== uid) return;
  const safeId = record.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
  const path = `sessions/${safeId}`;
  try {
    const existing = await getDoc(doc(db, 'sessions', safeId));
    if (!existing.exists()) {
      await setDoc(doc(db, 'sessions', safeId), {
        id: safeId,
        ownerId: uid,
        mode: record.mode,
        title: record.title.slice(0, 160),
        topic: record.topic.slice(0, 240),
        audience: record.audience.slice(0, 64),
        summary: record.summary.slice(0, 4000),
        conceptProgress: Math.max(0, Math.min(100, record.conceptProgress)),
        attendanceCount: Math.max(1, Math.min(10000, record.attendanceCount)),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(
        doc(db, 'sessions', safeId),
        {
          title: record.title.slice(0, 160),
          topic: record.topic.slice(0, 240),
          audience: record.audience.slice(0, 64),
          summary: record.summary.slice(0, 4000),
          conceptProgress: Math.max(0, Math.min(100, record.conceptProgress)),
          attendanceCount: Math.max(1, Math.min(10000, record.attendanceCount)),
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function listUserSessions(uid: string): Promise<SavedSessionSummary[]> {
  const path = 'sessions';
  try {
    const q = query(
      collection(db, path),
      where('ownerId', '==', uid),
      orderBy('updatedAt', 'desc'),
      limit(30)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: String(data.id || d.id),
        ownerId: String(data.ownerId || uid),
        mode: data.mode || 'personal',
        title: String(data.title || 'Session'),
        topic: String(data.topic || ''),
        audience: String(data.audience || ''),
        summary: String(data.summary || ''),
        conceptProgress: Number(data.conceptProgress) || 0,
        attendanceCount: Number(data.attendanceCount) || 1,
        createdAt: data.createdAt?.toDate ? data.createdAt.toDate().toISOString() : undefined,
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveAcademyModuleProgress(params: {
  userId: string;
  pathId: string;
  moduleId: string;
  status: 'not_started' | 'in_progress' | 'completed';
}): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid || params.userId !== uid) return;
  const progressId = `${uid}_${params.pathId}_${params.moduleId}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
  const path = `academyProgress/${progressId}`;
  try {
    await setDoc(doc(db, 'academyProgress', progressId), {
      id: progressId,
      userId: uid,
      pathId: params.pathId.slice(0, 80),
      moduleId: params.moduleId.slice(0, 80),
      status: params.status,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function listAcademyProgress(
  uid: string
): Promise<Record<string, 'not_started' | 'in_progress' | 'completed'>> {
  const path = 'academyProgress';
  try {
    const q = query(collection(db, path), where('userId', '==', uid), limit(100));
    const snap = await getDocs(q);
    const result: Record<string, 'not_started' | 'in_progress' | 'completed'> = {};
    for (const d of snap.docs) {
      const data = d.data();
      if (data.moduleId && data.status) {
        result[String(data.moduleId)] = data.status;
      }
    }
    return result;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}
