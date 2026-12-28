import { bandFromFrequency } from '../utils/qso-autofill';
import type { QSOInsert, ValidationResult } from '$lib/logic/types/qso';
import { BANDS, MODES } from '$lib/logic/types/qso';
import { isValid as dfnsIsValid, parseISO } from 'date-fns';

export {
	DUPLICATE_LOOKUP_WINDOW_MS,
	POSSIBLE_DUPLICATE_WINDOW_MS,
	classifyQSODuplicate,
	qsoExactDuplicateKey,
	type QSODuplicateCandidate,
	type QSODuplicateClassification,
	type QSODuplicateInput,
	type QSODuplicateMatch,
	type QSODuplicateStatus
} from './qso-duplicates';

const PHONE_MODES = new Set(['SSB', 'FM', 'AM', 'DV']);
const SIGNAL_REPORT_MODES = new Set(['FT8', 'FT4', 'JT65', 'JS8']);
const BASE_CALLSIGN_PATTERN = /^[A-Z0-9]{1,3}\d[A-Z0-9]{1,4}$/;
const PORTABLE_PREFIX_PATTERN = /^[A-Z0-9]{1,4}\d[A-Z0-9]{0,4}$/;
const PORTABLE_SUFFIXES = new Set(['P', 'M', 'MM']);

function normalize(value: string): string {
	return value.trim().toUpperCase();
}

// Non-Eyeball rows require a band in Postgres, including frequency-only imports.
export function resolveQSOBand(qso: Pick<QSOInsert, 'band' | 'freq' | 'is_eyeball'>) {
	return (
		qso.band?.trim() ||
		(!qso.is_eyeball && qso.freq != null ? bandFromFrequency(qso.freq) : undefined)
	);
}

function isValidISOTimestamp(value: string): boolean {
	if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/.test(value))
		return false;
	const parsed = parseISO(value);
	return dfnsIsValid(parsed);
}

function isValidMode(mode: string): boolean {
	return MODES.includes(normalize(mode) as (typeof MODES)[number]);
}

export function validateCallsign(callsign: string): boolean {
	const normalized = normalize(callsign);

	if (normalized.length < 3 || normalized.length > 20) {
		return false;
	}

	const parts = normalized.split('/');

	if (parts.some((part) => !part || !/^[A-Z0-9]+$/.test(part))) {
		return false;
	}

	if (parts.length === 1) {
		return BASE_CALLSIGN_PATTERN.test(parts[0]);
	}

	if (parts.length === 2) {
		const [first, second] = parts;

		return (
			(BASE_CALLSIGN_PATTERN.test(first) && PORTABLE_SUFFIXES.has(second)) ||
			(PORTABLE_PREFIX_PATTERN.test(first) && BASE_CALLSIGN_PATTERN.test(second))
		);
	}

	if (parts.length === 3) {
		const [prefix, base, suffix] = parts;

		return (
			PORTABLE_PREFIX_PATTERN.test(prefix) &&
			BASE_CALLSIGN_PATTERN.test(base) &&
			PORTABLE_SUFFIXES.has(suffix)
		);
	}

	return false;
}

export function validateGridSquare(grid: string): boolean {
	return /^[A-R]{2}\d{2}(?:[A-X]{2})?$/i.test(grid.trim());
}

export function validateBand(band: string): boolean {
	return BANDS.includes(band.trim().toLowerCase() as (typeof BANDS)[number]);
}

export function validateRST(rst: string, mode: string): boolean {
	const normalizedMode = normalize(mode);
	const value = rst.trim();

	if (SIGNAL_REPORT_MODES.has(normalizedMode) && isValidSignalReport(value)) {
		return true;
	}

	if (PHONE_MODES.has(normalizedMode)) {
		return /^[1-5][1-9](?:[1-9])?(?:\+\d{0,3})?$/.test(value);
	}

	return /^[1-5][1-9][1-9](?:\+\d{0,3})?$/.test(value);
}

function isValidSignalReport(value: string): boolean {
	if (!/^[+-]?\d{1,2}$/.test(value)) {
		return false;
	}

	const report = Number(value);
	return Number.isInteger(report) && report >= -50 && report <= 49;
}

export function defaultRSTForMode(mode: string): string {
	const normalizedMode = normalize(mode);

	if (SIGNAL_REPORT_MODES.has(normalizedMode)) {
		return '+00';
	}

	return PHONE_MODES.has(normalizedMode) ? '59' : '599';
}

export function validateQSO(qso: QSOInsert): ValidationResult {
	const errors: ValidationResult['errors'] = [];

	if (!qso.profile_id?.trim()) {
		errors.push({ field: 'profileId', code: 'REQUIRED' });
	}

	if (!qso.callsign?.trim()) {
		errors.push({ field: 'callsign', code: 'REQUIRED' });
	} else if (!validateCallsign(qso.callsign)) {
		errors.push({ field: 'callsign', code: 'INVALID_FORMAT' });
	}

	if (!qso.time_on?.trim()) {
		errors.push({ field: 'timeOn', code: 'REQUIRED' });
	} else if (!isValidISOTimestamp(qso.time_on)) {
		errors.push({ field: 'timeOn', code: 'INVALID_FORMAT' });
	}

	if (qso.time_off != null) {
		if (!isValidISOTimestamp(qso.time_off)) {
			errors.push({ field: 'timeOff', code: 'INVALID_FORMAT' });
		} else if (isValidISOTimestamp(qso.time_on) && parseISO(qso.time_off) < parseISO(qso.time_on)) {
			errors.push({ field: 'timeOff', code: 'BEFORE_START' });
		}
	}

	if (!qso.is_eyeball && !resolveQSOBand(qso)) {
		errors.push({ field: 'band', code: 'REQUIRED' });
	}

	if (qso.freq != null && (!Number.isFinite(qso.freq) || qso.freq <= 0)) {
		errors.push({ field: 'freq', code: 'INVALID_FORMAT' });
	}

	// JSON would serialize non-finite numbers as null, silently clearing stored fields.
	if (
		Object.entries(qso).some(
			([key, value]) => key !== 'freq' && typeof value === 'number' && !Number.isFinite(value)
		)
	) {
		errors.push({ field: 'numeric', code: 'INVALID_FORMAT' });
	}

	if (qso.grid_square && !validateGridSquare(qso.grid_square)) {
		errors.push({ field: 'gridSquare', code: 'INVALID_GRID' });
	}

	if (!qso.is_eyeball) {
		if (qso.band && !validateBand(qso.band)) {
			errors.push({ field: 'band', code: 'INVALID_BAND' });
		}

		if (qso.mode && !isValidMode(qso.mode)) {
			errors.push({ field: 'mode', code: 'INVALID_MODE' });
		}

		const mode = qso.mode ?? 'CW';

		if (qso.rst_sent && !validateRST(qso.rst_sent, mode)) {
			errors.push({ field: 'rstSent', code: 'INVALID_RST' });
		}

		if (qso.rst_rcvd && !validateRST(qso.rst_rcvd, mode)) {
			errors.push({ field: 'rstRcvd', code: 'INVALID_RST' });
		}
	}
	return {
		valid: errors.length === 0,
		errors
	};
}
