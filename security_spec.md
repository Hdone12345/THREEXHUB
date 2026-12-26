# 3X Hub Firestore Security Specification (Phase 0)

## 1. Data Invariants
1. **Strict ₦0.00 Starting Balance**: Every new `/users/{userId}` and `/portalWallets/{walletId}` document MUST be created with `walletBalance == 0` (and `walletBalanceKobo == 0`, `txCount == 0`, `lastTxId == 'init'`). Non-zero initial balances are rejected by rules.
2. **Atomic Ledger-Bound Wallet Mutations**: Every update to `/portalWallets/{walletId}` MUST occur inside a Firestore transaction alongside an immutable `/portalWallets/{walletId}/transactions/{txId}` entry referenced by `lastTxId`, verifying exact integer kobo arithmetic (`debit`: `existing.walletBalanceKobo >= tx.amountKobo && incoming.walletBalanceKobo == existing.walletBalanceKobo - tx.amountKobo`; `credit`: `tx.amountKobo > 0 && incoming.walletBalanceKobo == existing.walletBalanceKobo + tx.amountKobo`), `txCount == existing.txCount + 1`, and non-negative balance.
3. **Immutable Financial Ledger & Paystack Idempotency Lock**: `/portalWallets/{walletId}/transactions/{txId}` and `/paystackCredits/{refHash}` strictly forbid `update` and `delete`, guaranteeing spent funds never reappear and Paystack references can never be double-credited or replayed after refresh, Incognito, or redeploys.
4. **Monotonic Global Reset Epoch**: `/portalSystem/walletConfig` only allows `resetEpoch` to strictly increment by `+1` with strictly increasing `lastResetAtMs`, preventing rollback of an Admin "Reset All Wallets to ₦0.00" operation.
5. **PII Isolation**: `/users/{userId}` contains private email and wallet balance; only the authenticated owner (`request.auth.uid == userId`) or a verified admin (`isSuperAdmin()`) may read or update it. Blanket listing on `/portalWallets`, `/paystackCredits`, `/portalSystem`, `/usernames`, `/portalIdentifiers`, and `/portalAccounts` is forbidden (`allow list: if false`).
6. **Zero-PII Public Username Registry & Blinded Identifier Index**: `/usernames/{username}` and `/portalIdentifiers/{identifierHash}` store zero plaintext PII, forbid `list` and `update`, and bind atomically to `/portalAccounts/{accountId}`.
7. **Master Gate**: Every document inside `/users/{userId}/transactions/{txId}`, `/users/{userId}/serviceRequests/{requestId}`, and `/portalWallets/{walletId}/transactions/{txId}` requires its parent document to exist (`exists(...)`) and belong to the matching user/wallet ID.
8. **Immutable Ownership & Server Timestamps**: `uid`, `userId`, `walletId`, `accountId`, and `createdAt` cannot be modified after creation. All `createdAt`, `updatedAt`, and ledger `timestamp` fields must equal `request.time`.
9. **No Self-Assigned Roles or Shadow Fields**: Every collection uses strict `hasAll` + `hasOnly` allowlists; clients cannot create or modify `/admins/{adminId}` or inject `role`/`isAdmin` shadow keys.
10. **Lightweight Firebase Storage Metadata Only**: `/slipUploads/{docId}`, `/verifications/{docId}`, `/a4_batches/{docId}`, and `/receipts/{docId}` store ONLY `docId`, `userId`, `category`, `downloadURL` (strictly `https://firebasestorage.googleapis.com/` or `https://storage.googleapis.com/`), `storagePath` (strictly matching its folder prefix), `fileName`, `contentType`, `fileSize` (1..25MB), `reference`, `label`, and `createdAt == request.time`. Heavy `pdf_base64` or `dataUrl` blobs are strictly blocked via `hasOnly`.

## 2. Attack Payloads (Must Return PERMISSION_DENIED)
1. **Unauthenticated Profile Read**: `GET /users/user_1` with `auth == null`.
2. **Cross-User PII Leak**: `GET /users/user_2` authenticated as `user_1`.
3. **Shadow Role Injection on Create**: `CREATE /users/user_1` with extra field `isAdmin: true`.
4. **Unverified Email Write**: `CREATE /users/user_1` with `auth.token.email_verified == false`.
5. **Spoofed Admin Email**: `GET /users/user_2` with `email: "harunaishaq2456@gmail.com"` and `email_verified: false`.
6. **Client Timestamp Forgery**: `CREATE /usernames/haruna_3x` or `/portalWallets/acc_.../transactions/tx_1` with client timestamp instead of `request.time`.
7. **ID Poisoning Attack**: `CREATE /usernames/bad$id..1500chars` or `/portalWallets/bad$id` failing ID regex validation.
8. **Non-Zero Starting Balance Injection**: `CREATE /users/user_1` or `CREATE /portalWallets/acc_...` with `walletBalance: 5000`.
9. **Collection Enumeration Scrape**: `LIST /portalWallets`, `LIST /paystackCredits`, `LIST /portalSystem`, `LIST /usernames`, `LIST /portalAccounts`, or `LIST /portalIdentifiers`.
10. **Overdraft / Negative Balance Debit**: `UPDATE /portalWallets/acc_...` attempting `walletBalanceKobo < 0` or debit exceeding `existing.walletBalanceKobo`.
11. **Wallet Balance Mutation Without Atomic Ledger Entry**: `UPDATE /portalWallets/acc_...` changing `walletBalanceKobo` without simultaneously creating the matching `/portalWallets/{walletId}/transactions/{lastTxId}` record.
12. **Ledger Deletion / Tampering or Paystack Lock Deletion**: `UPDATE` or `DELETE` on `/portalWallets/{walletId}/transactions/{txId}` or `/paystackCredits/{refHash}`.
13. **Reset Epoch Rollback**: `UPDATE /portalSystem/walletConfig` attempting to decrement `resetEpoch` or rewind `lastResetAtMs`.
14. **Terminal State Bypass & Admin Escalation**: `UPDATE /users/user_1/serviceRequests/req_1` changing `Completed` back to `Pending` or `CREATE /admins/user_1` by a standard user.
15. **Heavy Base64 Injection or Untrusted URL in Metadata**: `CREATE /verifications/ver_1` with `pdf_base64` field or a non-Firebase-Storage `downloadURL`.
