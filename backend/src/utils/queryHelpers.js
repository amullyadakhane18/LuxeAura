/**
 * Query sanitization helpers for product search and pagination (ISS-004).
 */

const DEFAULT_PAGE = 1;
const MAX_PAGE = 10000;
const DEFAULT_LIMIT = 8;
const MAX_LIMIT = 100;
const MAX_SEARCH_LENGTH = 200;

/**
 * Escapes all RegExp metacharacters so user input is treated as literal text.
 * @param {string} value
 * @returns {string}
 */
function escapeRegex(value) {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Builds a safe case-insensitive RegExp from raw search query input.
 * Returns null when input is missing, non-string, or empty/whitespace-only.
 * @param {unknown} rawSearch
 * @returns {RegExp | null}
 */
function buildSafeSearchRegex(rawSearch) {
    if (typeof rawSearch !== 'string') {
        return null;
    }

    const trimmed = rawSearch.trim();
    if (!trimmed) {
        return null;
    }

    const bounded = trimmed.slice(0, MAX_SEARCH_LENGTH);
    return new RegExp(escapeRegex(bounded), 'i');
}

/**
 * Parses a strictly positive integer from a query value.
 * Rejects decimals, negative numbers, zero, non-numeric strings, NaN, Infinity, and arrays.
 * @param {unknown} rawValue
 * @returns {number | null}
 */
function parsePositiveInteger(rawValue) {
    if (typeof rawValue === 'number') {
        if (!Number.isSafeInteger(rawValue) || rawValue < 1) {
            return null;
        }
        return rawValue;
    }

    if (typeof rawValue !== 'string') {
        return null;
    }

    const trimmed = rawValue.trim();
    if (!/^\d+$/.test(trimmed)) {
        return null;
    }

    const parsed = Number(trimmed);
    if (!Number.isSafeInteger(parsed) || parsed < 1) {
        return null;
    }

    return parsed;
}

/**
 * Validates and normalizes pagination query parameters.
 * @param {unknown} rawPage
 * @param {unknown} rawLimit
 * @returns {{ currentPage: number, itemsPerPage: number, skip: number }}
 */
function parsePagination(rawPage, rawLimit) {
    const parsedPage = parsePositiveInteger(rawPage);
    const currentPage = parsedPage === null
        ? DEFAULT_PAGE
        : Math.min(parsedPage, MAX_PAGE);

    const parsedLimit = parsePositiveInteger(rawLimit);
    const itemsPerPage = parsedLimit === null
        ? DEFAULT_LIMIT
        : Math.min(parsedLimit, MAX_LIMIT);

    const skip = (currentPage - 1) * itemsPerPage;

    return {
        currentPage,
        itemsPerPage,
        skip
    };
}

module.exports = {
    DEFAULT_PAGE,
    MAX_PAGE,
    DEFAULT_LIMIT,
    MAX_LIMIT,
    MAX_SEARCH_LENGTH,
    escapeRegex,
    buildSafeSearchRegex,
    parsePagination
};
