import type { QSO, QSOInsert } from '$lib/logic/types/qso';

export const POSSIBLE_DUPLICATE_WINDOW_MS = 5 * 60 * 1000;
export const DUPLICATE_LOOKUP_WINDOW_MS = 10 * 60 * 1000;

export type QSODuplicateCandidate = Pick<
	QSO,
	'id' | 'profile_id' | 'callsign' | 'time_on' | 'band' | 'mode'
>;

export type QSODuplicateInput = Pick<
	QSOInsert,
	'profile_id' | 'callsign' | 'time_on' | 'band' | 'mode'
>;

export type QSODuplicateStatus = 'new' | 'exactDuplicate' | 'possibleDuplicate';

export interface QSODuplicateMatch {
	qso: QSODuplicateCandidate;
	reasons: string[];
	timeDeltaMs: number;
}

export interface QSODuplicateClassification {
	status: QSODuplicateStatus;
	exactMatches: QSODuplicateMatch[];
	possibleMatches: QSODuplicateMatch[];
}

const PHONE_MODES = new Set(['SSB', 'USB', 'LSB', 'AM', 'FM', 'DV']);
const DIGITAL_MODES = new Set(['FT8', 'FT4', 'RTTY', 'PSK31', 'JT65', 'JS8', 'SSTV', 'DIGITAL']);

function normalizeText(value: string | undefined): string {
	return (value ?? '').trim().toUpperCase();
}

function normalizeBand(value: string | undefined): string {
	return (value ?? '').trim().toLowerCase();
}

function timestampMs(value: string): number {
	const ms = Date.parse(value);

	return Number.isFinite(ms) ? ms : Number.NaN;
}

function timestampIdentity(value: string): string {
	const ms = timestampMs(value);

	return Number.isFinite(ms) ? String(ms) : value.trim();
}

function modeGroup(mode: string | undefined): string {
	const normalized = normalizeText(mode);

	if (PHONE_MODES.has(normalized)) return 'PHONE';
	if (DIGITAL_MODES.has(normalized)) return 'DIGITAL';
	return normalized;
}

export function qsoExactDuplicateKey(qso: QSODuplicateInput): string {
	return [
		normalizeText(qso.profile_id),
		normalizeText(qso.callsign),
		timestampIdentity(qso.time_on),
		normalizeBand(qso.band)
	].join('\u0000');
}

function sameIdentityScope(a: QSODuplicateInput, b: QSODuplicateInput): boolean {
	return (
		normalizeText(a.profile_id) === normalizeText(b.profile_id) &&
		normalizeText(a.callsign) === normalizeText(b.callsign) &&
		normalizeBand(a.band) === normalizeBand(b.band)
	);
}

function isExactDuplicate(a: QSODuplicateInput, b: QSODuplicateInput): boolean {
	return sameIdentityScope(a, b) && timestampMs(a.time_on) === timestampMs(b.time_on);
}

function possibleReasons(
	qso: QSODuplicateInput,
	candidate: QSODuplicateCandidate,
	windowMs: number
): string[] {
	if (!sameIdentityScope(qso, candidate)) {
		return [];
	}

	const qsoTime = timestampMs(qso.time_on);
	const candidateTime = timestampMs(candidate.time_on);

	if (!Number.isFinite(qsoTime) || !Number.isFinite(candidateTime)) {
		return [];
	}

	const delta = Math.abs(qsoTime - candidateTime);

	if (delta === 0 || delta > windowMs) {
		return [];
	}

	const normalizedMode = normalizeText(qso.mode);
	const normalizedCandidateMode = normalizeText(candidate.mode);

	if (normalizedMode && normalizedMode === normalizedCandidateMode) {
		return ['same-callsign-band-mode-near-time'];
	}

	if (modeGroup(qso.mode) && modeGroup(qso.mode) === modeGroup(candidate.mode)) {
		return ['same-callsign-band-mode-group-near-time'];
	}

	return [];
}

export function classifyQSODuplicate(
	qso: QSODuplicateInput,
	candidates: QSODuplicateCandidate[],
	options: { possibleWindowMs?: number } = {}
): QSODuplicateClassification {
	const possibleWindowMs = options.possibleWindowMs ?? POSSIBLE_DUPLICATE_WINDOW_MS;
	const exactMatches: QSODuplicateMatch[] = [];
	const possibleMatches: QSODuplicateMatch[] = [];

	for (const candidate of candidates) {
		const timeDeltaMs = Math.abs(timestampMs(qso.time_on) - timestampMs(candidate.time_on));

		if (isExactDuplicate(qso, candidate)) {
			exactMatches.push({
				qso: candidate,
				reasons: ['same-profile-callsign-time-band'],
				timeDeltaMs: 0
			});
			continue;
		}

		const reasons = possibleReasons(qso, candidate, possibleWindowMs);

		if (reasons.length > 0) {
			possibleMatches.push({ qso: candidate, reasons, timeDeltaMs });
		}
	}

	return {
		status:
			exactMatches.length > 0
				? 'exactDuplicate'
				: possibleMatches.length > 0
					? 'possibleDuplicate'
					: 'new',
		exactMatches,
		possibleMatches
	};
}
