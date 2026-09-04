import { describe, expect, it } from 'vitest';
import type { QSO } from '$lib/logic/types/qso';
import {
	classifyQSODuplicate,
	qsoExactDuplicateKey,
	type QSODuplicateInput
} from './qso-duplicates';

function qso(overrides: Partial<QSODuplicateInput> = {}): QSODuplicateInput {
	return {
		profile_id: 'profile-1',
		callsign: 'K1ABC',
		time_on: '2026-01-15T12:34:56Z',
		band: '20m',
		mode: 'SSB',
		...overrides
	};
}

function candidate(overrides: Partial<QSO> = {}): QSO {
	return {
		id: 'qso-1',
		profile_id: 'profile-1',
		callsign: 'K1ABC',
		time_on: '2026-01-15T12:34:56Z',
		band: '20m',
		mode: 'SSB',
		is_eyeball: false,
		created_at: '2026-01-15T12:34:56.000Z',
		updated_at: '2026-01-15T12:34:56.000Z',
		...overrides
	};
}

describe('QSO duplicate classification', () => {
	it('uses normalized profile, callsign, timestamp, and band for exact duplicate keys', () => {
		expect(qsoExactDuplicateKey(qso({ callsign: ' k1abc ', band: '20M' }))).toBe(
			qsoExactDuplicateKey(qso())
		);
	});

	it('classifies exact duplicates by profile, callsign, time_on, and band', () => {
		expect(classifyQSODuplicate(qso(), [candidate()])).toMatchObject({
			status: 'exactDuplicate',
			exactMatches: [
				{
					reasons: ['same-profile-callsign-time-band'],
					timeDeltaMs: 0
				}
			],
			possibleMatches: []
		});
	});

	it('classifies same callsign band and mode near time as possible duplicate', () => {
		expect(
			classifyQSODuplicate(qso(), [candidate({ time_on: '2026-01-15T12:37:00Z' })])
		).toMatchObject({
			status: 'possibleDuplicate',
			exactMatches: [],
			possibleMatches: [{ reasons: ['same-callsign-band-mode-near-time'] }]
		});
	});

	it('uses mode groups for nearby possible duplicates', () => {
		expect(
			classifyQSODuplicate(qso({ mode: 'SSB' }), [
				candidate({ mode: 'FM', time_on: '2026-01-15T12:37:00Z' })
			])
		).toMatchObject({
			status: 'possibleDuplicate',
			possibleMatches: [{ reasons: ['same-callsign-band-mode-group-near-time'] }]
		});
	});

	it('keeps portable callsigns distinct from base callsigns', () => {
		expect(
			classifyQSODuplicate(qso({ callsign: 'K1ABC/P' }), [candidate({ callsign: 'K1ABC' })])
		).toMatchObject({ status: 'new' });
	});

	it('does not flag different bands as duplicates during quick band changes', () => {
		expect(
			classifyQSODuplicate(qso({ band: '40m' }), [
				candidate({ band: '20m', time_on: '2026-01-15T12:37:00Z' })
			])
		).toMatchObject({ status: 'new' });
	});
});
