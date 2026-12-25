const { stripAnsi, redactSecrets } = require('./logger');

class AppError extends Error {
    constructor(
        message,
        {
            code = 'INTERNAL_ERROR',
            statusCode = 500,
            retryable = false,
            details = null,
            cause = null,
        } = {}
    ) {
        super(stripAnsi(message || 'Unexpected error'));
        this.name = this.constructor.name;
        this.code = code;
        this.statusCode = statusCode;
        this.retryable = Boolean(retryable);
        this.details = details;
        if (cause) this.cause = cause;
    }
}

class ValidationError extends AppError {
    constructor(message, details = null) {
        super(message, { code: 'VALIDATION_ERROR', statusCode: 400, retryable: false, details });
    }
}

class AuthError extends AppError {
    constructor(message = 'Authentication required.') {
        super(message, { code: 'AUTH_ERROR', statusCode: 401, retryable: false });
    }
}

class NotFoundError extends AppError {
    constructor(message = 'Resource not found.') {
        super(message, { code: 'NOT_FOUND', statusCode: 404, retryable: false });
    }
}

class ConflictError extends AppError {
    constructor(message = 'Operation conflict.') {
        super(message, { code: 'CONFLICT', statusCode: 409, retryable: false });
    }
}

class ExternalServiceError extends AppError {
    constructor(message, details = null) {
        super(message, { code: 'EXTERNAL_SERVICE_ERROR', statusCode: 502, retryable: true, details });
    }
}

class BrowserError extends AppError {
    constructor(message, details = null) {
        super(message, { code: 'BROWSER_ERROR', statusCode: 503, retryable: true, details });
    }
}

class StorageError extends AppError {
    constructor(message, details = null) {
        super(message, { code: 'STORAGE_ERROR', statusCode: 500, retryable: false, details });
    }
}

/**
 * Strip ANSI escape codes and collapse verbose multi-line Playwright Call logs
 * into a crisp, readable single-line error summary.
 */
function cleanErrorMessage(errOrString, maxLen = 240) {
    const raw =
        errOrString instanceof Error
            ? errOrString.message || errOrString.name
            : String(errOrString ?? 'Unknown error');
    const cleaned = redactSecrets(stripAnsi(raw));

    // Drop Playwright's noisy "Call log:\n  - waiting for..." suffix for summary display
    const withoutCallLog = cleaned.split(/\r?\n\s*Call log:/i)[0];
    const firstLines = withoutCallLog
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean)
        .slice(0, 2)
        .join(' — ');

    const result = firstLines || 'Unknown error';
    return result.length > maxLen ? `${result.slice(0, maxLen - 1)}…` : result;
}

/**
 * Classify a retry-queue error into a structured category, determine whether it is
 * transient/retryable, and calculate exponential backoff.
 */
function classifyRetryError(errOrString, attempts = 1, maxAttempts = 5) {
    const cleanMessage = cleanErrorMessage(errOrString);
    const lower = cleanMessage.toLowerCase();

    let category = 'UNKNOWN';
    let retryable = true;

    if (/not currently mounted|could not locate message|detached from dom/i.test(lower)) {
        category = 'DOM_UNMOUNTED';
        retryable = true;
    } else if (/media viewer modal did not open|album opened with 0 photos|no image blob/i.test(lower)) {
        category = 'MEDIA_VIEWER';
        retryable = true;
    } else if (/timeout|timed out|exceeded/i.test(lower)) {
        category = 'TIMEOUT';
        retryable = true;
    } else if (/net::|econn|enotfound|fetch failed|network|socket|503|502|429/i.test(lower)) {
        category = 'NETWORK';
        retryable = true;
    } else if (/target page, context or browser has been closed|browser.*closed|not open/i.test(lower)) {
        category = 'BROWSER_CLOSED';
        retryable = true;
    } else if (/message.*deleted|no longer available|unsupported file|invalid.*path|not found on disk/i.test(lower)) {
        category = 'PERMANENT';
        retryable = false;
    }

    const effectiveMax = Math.max(1, Number(maxAttempts) || 5);
    const currentAttempts = Math.max(1, Number(attempts) || 1);
    const exhausted = currentAttempts >= effectiveMax;
    const isPermanent = !retryable || exhausted;

    // Exponential backoff: 15s, 30s, 60s, 120s, 240s (capped at 10m)
    const backoffMs = isPermanent
        ? 0
        : Math.min(10 * 60 * 1000, 15000 * Math.pow(2, Math.max(0, currentAttempts - 1)));
    const nextRetryAt = isPermanent ? null : new Date(Date.now() + backoffMs).toISOString();

    return {
        category: isPermanent && category === 'UNKNOWN' ? 'PERMANENT' : category,
        retryable: !isPermanent,
        status: isPermanent ? 'Permanent' : 'Queued',
        cleanMessage,
        backoffMs,
        nextRetryAt,
    };
}

module.exports = {
    AppError,
    ValidationError,
    AuthError,
    NotFoundError,
    ConflictError,
    ExternalServiceError,
    BrowserError,
    StorageError,
    cleanErrorMessage,
    classifyRetryError,
};
