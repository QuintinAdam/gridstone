export type SecurityErrorCode =
  | 'NULL_BYTE'
  | 'PATH_TRAVERSAL'
  | 'FORBIDDEN_GIT_PATH'
  | 'INVALID_LOOPBACK'
  | 'INVALID_SPAWN'
  | 'FILE_TOO_LARGE';

export class SecurityError extends Error {
  readonly code: SecurityErrorCode;

  constructor(code: SecurityErrorCode, message: string) {
    super(message);
    this.name = 'SecurityError';
    this.code = code;
  }
}
