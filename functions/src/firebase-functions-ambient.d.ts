/**
 * functions/src/firebase-functions-ambient.d.ts
 *
 * Strict ambient TypeScript module declarations for `firebase-functions/v2/https`,
 * `firebase-functions/v2/firestore`, `firebase-admin/app`, `firebase-admin/auth`,
 * `firebase-admin/firestore`, and `firebase-admin/messaging` so both root `tsc -b`
 * and `tsc -p functions/tsconfig.json` compile `functions/src` cleanly without requiring
 * `firebase-admin` or `firebase-functions` inside the static PWA's root `node_modules`.
 */

declare module 'firebase-functions/v2/https' {
  export type HttpsErrorCode =
    | 'ok'
    | 'cancelled'
    | 'unknown'
    | 'invalid-argument'
    | 'deadline-exceeded'
    | 'not-found'
    | 'already-exists'
    | 'permission-denied'
    | 'resource-exhausted'
    | 'failed-precondition'
    | 'aborted'
    | 'out-of-range'
    | 'unimplemented'
    | 'internal'
    | 'unavailable'
    | 'data-loss'
    | 'unauthenticated';

  export class HttpsError extends Error {
    readonly code: HttpsErrorCode;
    readonly details?: unknown;
    constructor(code: HttpsErrorCode, message: string, details?: unknown);
  }

  export interface CallableAuthData {
    uid: string;
    token: Record<string, unknown>;
  }

  export interface CallableRequest<T = unknown> {
    data: T;
    auth?: CallableAuthData;
    rawRequest?: unknown;
  }

  export interface CallableOptions {
    region?: string | string[];
    serviceAccount?: string;
    maxInstances?: number;
    concurrency?: number;
    cpu?: number | 'gcf_gen1';
    memory?: '128MiB' | '256MiB' | '512MiB' | '1GiB';
    timeoutSeconds?: number;
    enforceAppCheck?: boolean;
    consumeAppCheckToken?: boolean;
    cors?: Array<string | RegExp> | boolean | string | RegExp;
  }

  export interface CallableFunction<TReq, TRes = unknown> {
    (req: unknown, res: unknown): Promise<void>;
    run(request: CallableRequest<TReq>): TRes;
  }

  export function onCall<TReq = unknown, TReturn = unknown>(
    options: CallableOptions,
    handler: (request: CallableRequest<TReq>) => TReturn,
  ): CallableFunction<TReq, TReturn extends Promise<unknown> ? TReturn : Promise<TReturn>>;

  export function onCall<TReq = unknown, TReturn = unknown>(
    handler: (request: CallableRequest<TReq>) => TReturn,
  ): CallableFunction<TReq, TReturn extends Promise<unknown> ? TReturn : Promise<TReturn>>;
}

declare module 'firebase-functions/v2/firestore' {
  import type {
    DocumentData,
    DocumentSnapshot,
    QueryDocumentSnapshot as AdminQueryDocumentSnapshot,
  } from 'firebase-admin/firestore';

  export type { DocumentData, DocumentSnapshot };
  export type QueryDocumentSnapshot<T = DocumentData> = AdminQueryDocumentSnapshot<T>;

  type ExtractSegmentParam<Seg extends string> = Seg extends `{${infer Param}=**}`
    ? Param
    : Seg extends `{${infer Param}}`
      ? Param
      : never;

  type ExtractDocumentParams<Doc extends string> = Doc extends `${infer Head}/${infer Tail}`
    ? ExtractSegmentParam<Head> | ExtractDocumentParams<Tail>
    : ExtractSegmentParam<Doc>;

  export type ParamsOf<Doc extends string> = [ExtractDocumentParams<Doc>] extends [never]
    ? Record<string, string>
    : { [K in ExtractDocumentParams<Doc>]: string };

  export interface Change<T> {
    readonly before: T;
    readonly after: T;
  }

  export interface FirestoreEvent<T, Params = Record<string, string>> {
    readonly id: string;
    readonly time: string;
    readonly location: string;
    readonly document: string;
    readonly params: Params;
    readonly data?: T;
  }

  export interface DocumentOptions<Document extends string = string> {
    document: Document;
    region?: string | string[];
    serviceAccount?: string;
    maxInstances?: number;
    concurrency?: number;
    cpu?: number | 'gcf_gen1';
    memory?: '128MiB' | '256MiB' | '512MiB' | '1GiB';
    timeoutSeconds?: number;
    database?: string;
    namespace?: string;
  }

  export interface CloudFunction<EventType> {
    (rawEvent: unknown): Promise<unknown>;
    run(event: EventType): Promise<unknown>;
  }

  export function onDocumentWritten<Document extends string = string>(
    document: Document,
    handler: (
      event: FirestoreEvent<Change<DocumentSnapshot> | undefined, ParamsOf<Document>>,
    ) => unknown | Promise<unknown>,
  ): CloudFunction<FirestoreEvent<Change<DocumentSnapshot> | undefined, ParamsOf<Document>>>;

  export function onDocumentWritten<Document extends string = string>(
    options: DocumentOptions<Document>,
    handler: (
      event: FirestoreEvent<Change<DocumentSnapshot> | undefined, ParamsOf<Document>>,
    ) => unknown | Promise<unknown>,
  ): CloudFunction<FirestoreEvent<Change<DocumentSnapshot> | undefined, ParamsOf<Document>>>;
}

declare module 'firebase-functions/v2/pubsub' {
  export interface PubSubMessage<T = unknown> {
    readonly data: string;
    readonly attributes: Record<string, string>;
    readonly messageId: string;
    readonly publishTime: string;
    readonly json: T;
  }

  export interface MessagePublishedData<T = unknown> {
    readonly message: PubSubMessage<T>;
    readonly subscription: string;
  }

  export interface CloudEvent<T> {
    readonly id: string;
    readonly time: string;
    readonly type: string;
    readonly source: string;
    readonly data: T;
  }

  export interface PubSubOptions {
    topic: string;
    region?: string | string[];
    serviceAccount?: string;
    maxInstances?: number;
    concurrency?: number;
    cpu?: number | 'gcf_gen1';
    memory?: '128MiB' | '256MiB' | '512MiB' | '1GiB';
    timeoutSeconds?: number;
  }

  export interface CloudFunction<EventType> {
    (rawEvent: unknown): Promise<unknown>;
    run(event: EventType): Promise<unknown>;
  }

  export function onMessagePublished<T = unknown>(
    options: PubSubOptions,
    handler: (event: CloudEvent<MessagePublishedData<T>>) => unknown | Promise<unknown>,
  ): CloudFunction<CloudEvent<MessagePublishedData<T>>>;
}

declare module 'firebase-admin/app' {
  export interface App {
    readonly name: string;
  }

  export function getApps(): App[];
  export function initializeApp(options?: Record<string, unknown>): App;
}

declare module 'firebase-admin/auth' {
  import type { App } from 'firebase-admin/app';

  export interface DecodedIdToken {
    readonly uid: string;
    readonly iat: number;
    readonly exp: number;
    readonly firebase?: {
      readonly sign_in_provider?: string;
    };
  }

  export interface UserInfo {
    readonly uid: string;
    readonly displayName?: string;
    readonly email?: string;
    readonly providerId: string;
  }

  export interface UserRecord {
    readonly uid: string;
    readonly email?: string;
    readonly emailVerified: boolean;
    readonly displayName?: string;
    readonly disabled: boolean;
    readonly providerData: UserInfo[];
  }

  export interface Auth {
    verifyIdToken(idToken: string, checkRevoked?: boolean): Promise<DecodedIdToken>;
    revokeRefreshTokens(uid: string): Promise<void>;
    getUser(uid: string): Promise<UserRecord>;
  }

  export function getAuth(app?: App): Auth;
}

declare module 'firebase-admin/firestore' {
  import type { App } from 'firebase-admin/app';

  export type DocumentData = Record<string, unknown>;

  export interface Timestamp {
    readonly seconds: number;
    readonly nanoseconds: number;
    toMillis(): number;
    toDate(): Date;
  }

  export class FieldPath {
    constructor(...fieldNames: string[]);
  }

  export class FieldValue {
    static delete(): FieldValue;
  }

  export interface DocumentSnapshot<T = DocumentData> {
    readonly id: string;
    readonly exists: boolean;
    readonly updateTime?: Timestamp;
    data(): T | undefined;
  }

  export interface QueryDocumentSnapshot<T = DocumentData> {
    readonly id: string;
    readonly exists: true;
    readonly updateTime?: Timestamp;
    data(): T;
  }

  export interface QuerySnapshot<T = DocumentData> {
    readonly docs: Array<QueryDocumentSnapshot<T>>;
    readonly empty: boolean;
    readonly size: number;
  }

  export interface SetOptions {
    merge?: boolean;
  }

  export interface DocumentReference<T = DocumentData> {
    readonly id: string;
    readonly path: string;
    get(): Promise<DocumentSnapshot<T>>;
    set(data: T, options?: SetOptions): Promise<unknown>;
    update(data: DocumentData): Promise<unknown>;
    update(
      field: string | FieldPath,
      value: unknown,
      ...moreFieldsAndValues: unknown[]
    ): Promise<unknown>;
    delete(): Promise<unknown>;
    collection(collectionPath: string): CollectionReference<DocumentData>;
  }

  export type WhereFilterOp =
    | '<'
    | '<='
    | '=='
    | '!='
    | '>='
    | '>'
    | 'array-contains'
    | 'in'
    | 'not-in'
    | 'array-contains-any';

  export interface Query<T = DocumentData> {
    where(fieldPath: string | FieldPath, opStr: WhereFilterOp, value: unknown): Query<T>;
    limit(limit: number): Query<T>;
    get(): Promise<QuerySnapshot<T>>;
  }

  export interface CollectionReference<T = DocumentData> extends Query<T> {
    readonly id: string;
    readonly path: string;
    doc(documentPath?: string): DocumentReference<T>;
    get(): Promise<QuerySnapshot<T>>;
  }

  export interface Transaction {
    get<T = DocumentData>(documentRef: DocumentReference<T>): Promise<DocumentSnapshot<T>>;
    get<T = DocumentData>(queryOrCollectionRef: Query<T>): Promise<QuerySnapshot<T>>;
    set<T = DocumentData>(
      documentRef: DocumentReference<T>,
      data: T,
      options?: SetOptions,
    ): Transaction;
    update(documentRef: DocumentReference<DocumentData>, data: DocumentData): Transaction;
    update(
      documentRef: DocumentReference<DocumentData>,
      field: string | FieldPath,
      value: unknown,
      ...moreFieldsAndValues: unknown[]
    ): Transaction;
    delete(documentRef: DocumentReference<DocumentData>): Transaction;
  }

  export interface Firestore {
    doc(documentPath: string): DocumentReference<DocumentData>;
    collection(collectionPath: string): CollectionReference<DocumentData>;
    runTransaction<T>(updateFunction: (transaction: Transaction) => Promise<T>): Promise<T>;
  }

  export function getFirestore(app?: App): Firestore;
}

declare module 'firebase-admin/messaging' {
  import type { App } from 'firebase-admin/app';

  export interface Notification {
    title?: string;
    body?: string;
    imageUrl?: string;
  }

  export interface WebpushNotification {
    title?: string;
    body?: string;
    icon?: string;
    badge?: string;
    tag?: string;
    renotify?: boolean;
    data?: unknown;
  }

  export interface WebpushFcmOptions {
    link?: string;
  }

  export interface WebpushConfig {
    headers?: Record<string, string>;
    data?: Record<string, string>;
    notification?: WebpushNotification;
    fcmOptions?: WebpushFcmOptions;
  }

  export interface MulticastMessage {
    tokens: string[];
    data?: Record<string, string>;
    notification?: Notification;
    webpush?: WebpushConfig;
  }

  export interface MessagingErrorInfo {
    readonly code: string;
    readonly message: string;
  }

  export interface SendResponse {
    readonly success: boolean;
    readonly messageId?: string;
    readonly error?: MessagingErrorInfo;
  }

  export interface BatchResponse {
    readonly responses: SendResponse[];
    readonly successCount: number;
    readonly failureCount: number;
  }

  export interface Messaging {
    sendEachForMulticast(message: MulticastMessage, dryRun?: boolean): Promise<BatchResponse>;
  }

  export function getMessaging(app?: App): Messaging;
}
