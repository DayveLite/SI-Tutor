# SI-Tutor Firestore Security Specification

## Data Invariants
1. Every document under `/users/{userId}` belongs strictly to `userId == request.auth.uid`; no cross-user reads or writes are permitted.
2. Every document under `/sessions/{sessionId}` has an immutable `ownerId` matching `request.auth.uid` on creation and update.
3. Every subcollection document under `/sessions/{sessionId}/snapshots/{snapshotId}` validates parent ownership via `get(/databases/$(database)/documents/sessions/$(sessionId)).data.ownerId == request.auth.uid`.
4. Every document under `/academyProgress/{progressId}` belongs strictly to `userId == request.auth.uid`.
5. All IDs match `^[a-zA-Z0-9_-]+$` and all strings and arrays enforce strict size limits.
6. All `createdAt` and `updatedAt` timestamps must match `request.time`.

## Adversarial Test Payloads ("Dirty Dozen")
1. Unauthenticated read on `/users/user_1` -> PERMISSION_DENIED.
2. Authenticated `user_a` reading `/users/user_b` -> PERMISSION_DENIED.
3. Creating `/users/user_a` with `uid: "user_b"` (identity spoofing) -> PERMISSION_DENIED.
4. Creating `/users/user_a` with extra ghost field `isAdmin: true` -> PERMISSION_DENIED.
5. Creating `/users/user_a` with `subjects` array of 25 items (> 15 max) -> PERMISSION_DENIED.
6. Updating `/users/user_a` with client-forged `createdAt` -> PERMISSION_DENIED.
7. Creating `/sessions/invalid id with spaces` (ID poisoning) -> PERMISSION_DENIED.
8. Creating `/sessions/s1` with `ownerId: "someone_else"` -> PERMISSION_DENIED.
9. Updating `/sessions/s1` to change `ownerId` -> PERMISSION_DENIED.
10. Listing `/sessions` without filtering by `ownerId == request.auth.uid` -> PERMISSION_DENIED.
11. Creating `/sessions/s1/snapshots/snap1` when `/sessions/s1` is owned by another user -> PERMISSION_DENIED.
12. Creating `/academyProgress/p1` with `status: "hacked_status"` -> PERMISSION_DENIED.
