export declare const STUDENT_CODE_FIELDS: readonly string[];
export declare const STUDENT_PLAINTEXT_PASSWORD_FIELDS: readonly string[];
export declare const STUDENT_HASH_FIELDS: readonly string[];
export declare const STUDENT_USERNAME_FIELDS: readonly string[];

export declare function sanitizeLoginInput(value: unknown): string;
export declare function normalizeStudentUsername(value: unknown): string;
export declare function hashStudentAccessCode(value: unknown): string;
export declare function buildStudentCodeVariants(value: unknown): string[];
export declare function buildStudentCodeHashes(value: unknown): string[];
export declare function hasIssuedAccessCode(
  profiles: readonly (Record<string, unknown> | null | undefined)[]
): boolean;
export declare function matchesStudentIdentifier(
  profiles: readonly (Record<string, unknown> | null | undefined)[],
  identifier: string,
  studentDocId?: string
): boolean;
export declare function matchesStudentCredentials(
  profiles: readonly (Record<string, unknown> | null | undefined)[],
  suppliedCode: string,
  identifier?: string
): boolean;
export declare function buildServerStudentAccessIndexEntry(
  studentDocId: string,
  studentData: Record<string, unknown> | null | undefined
): {
  codeHashes: string[];
  payload: {
    studentDocId: string;
    usernameHash: string;
    identifierHashes: string[];
    authEmail: string;
    schoolId: string;
    registrationType: 'school' | 'parent' | 'individual';
    active: boolean;
    updatedAt: Date;
  };
} | null;
