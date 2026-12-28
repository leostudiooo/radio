import { describe, expect, it } from 'vitest';
import type { QSOInsert } from '$lib/logic/types/qso';
import {
	validateBand,
	validateCallsign,
	defaultRSTForMode,
	validateGridSquare,
	validateQSO,
	validateRST
} from './index';

function createQSO(overrides: Partial<QSOInsert> = {}): QSOInsert {
	return {
		profile_id: 'profile-1',
		callsign: 'K1ABC',
		time_on: '2026-01-15T12:34:56Z',
		band: '20m',
		mode: 'SSB',
		rst_sent: '59',
		rst_rcvd: '57',
		is_eyeball: false,
		...overrides
	};
}

describe('isValidISOTimestamp (via validateQSO)', () => {
	it('accepts valid ISO timestamps with Z suffix', () => {
		const result = validateQSO(createQSO({ time_on: '2026-01-15T12:30:00Z' }));
		expect(result.errors.find((e) => e.field === 'timeOn')).toBeUndefined();
	});

	it('accepts valid ISO timestamps with timezone offset', () => {
		const result = validateQSO(createQSO({ time_on: '2026-01-15T12:30:00+00:00' }));
		expect(result.errors.find((e) => e.field === 'timeOn')).toBeUndefined();
	});

	it('rejects non-date strings', () => {
		const result = validateQSO(createQSO({ time_on: 'not-a-date' }));
		expect(result.errors).toContainEqual({ field: 'timeOn', code: 'INVALID_FORMAT' });
	});

	it('rejects time-only strings', () => {
		const result = validateQSO(createQSO({ time_on: '12:30:00' }));
		expect(result.errors).toContainEqual({ field: 'timeOn', code: 'INVALID_FORMAT' });
	});

	it('rejects empty strings as required', () => {
		const result = validateQSO(createQSO({ time_on: '' }));
		expect(result.errors).toContainEqual({ field: 'timeOn', code: 'REQUIRED' });
	});
});

describe('QSO validation helpers', () => {
	it('validates standard callsigns and portable/mobile suffixes', () => {
		expect(validateCallsign('K1ABC')).toBe(true);
		expect(validateCallsign('JA1ABC')).toBe(true);
		expect(validateCallsign('VK2XYZ/P')).toBe(true);
		expect(validateCallsign('N0CALL/M')).toBe(true);
		expect(validateCallsign('W1AW/MM')).toBe(true);
		expect(validateCallsign('DU1/NF0O')).toBe(true);
		expect(validateCallsign('DU1/NF0O/P')).toBe(true);
	});

	it('rejects malformed or out-of-range callsigns', () => {
		expect(validateCallsign('K1')).toBe(false);
		expect(validateCallsign('NO-DIGIT')).toBe(false);
		expect(validateCallsign('K1ABC/QRP')).toBe(false);
		expect(validateCallsign('THISCALLSIGNISFARTOOLONG')).toBe(false);
	});

	it('validates four- and six-character Maidenhead grid squares', () => {
		expect(validateGridSquare('OM89')).toBe(true);
		expect(validateGridSquare('OM89ab')).toBe(true);
		expect(validateGridSquare('FN31pr')).toBe(true);
		expect(validateGridSquare('ZZ99')).toBe(false);
		expect(validateGridSquare('OM8999')).toBe(false);
	});

	it('validates supported bands', () => {
		expect(validateBand('20m')).toBe(true);
		expect(validateBand('70cm')).toBe(true);
		expect(validateBand('11m')).toBe(false);
	});

	it('validates phone and CW/digital RST formats', () => {
		expect(validateRST('59', 'SSB')).toBe(true);
		expect(validateRST('599', 'SSB')).toBe(true);
		expect(validateRST('69', 'SSB')).toBe(false);
		expect(validateRST('599', 'CW')).toBe(true);
		expect(validateRST('59', 'CW')).toBe(false);
		expect(validateRST('599', 'FT8')).toBe(true);
		expect(validateRST('-9', 'FT8')).toBe(true);
		expect(validateRST('-09', 'FT8')).toBe(true);
		expect(validateRST('+05', 'FT8')).toBe(true);
		expect(validateRST('+00', 'FT8')).toBe(true);
		expect(validateRST('1', 'FT8')).toBe(true);
		expect(validateRST('-51', 'FT8')).toBe(false);
		expect(validateRST('+50', 'FT8')).toBe(false);
		expect(validateRST('-9', 'CW')).toBe(false);
		expect(validateRST('59+', 'SSB')).toBe(true);
		expect(validateRST('59+10', 'FM')).toBe(true);
		expect(validateRST('59+20', 'AM')).toBe(true);
		expect(validateRST('59++', 'SSB')).toBe(false);
		expect(validateRST('59+abc', 'SSB')).toBe(false);
		expect(validateRST('599+', 'CW')).toBe(true);
		expect(validateRST('599+15', 'FT8')).toBe(true);
	});

	it('returns mode-appropriate default reports', () => {
		expect(defaultRSTForMode('SSB')).toBe('59');
		expect(defaultRSTForMode('DV')).toBe('59');
		expect(defaultRSTForMode('CW')).toBe('599');
		expect(defaultRSTForMode('FT8')).toBe('+00');
	});

	it('accepts a complete valid QSO', () => {
		expect(validateQSO(createQSO())).toEqual({ valid: true, errors: [] });
	});

	it('returns required field errors for missing core fields and missing band/frequency', () => {
		const result = validateQSO(
			createQSO({ profile_id: '', callsign: '', time_on: '', band: undefined, freq: undefined })
		);

		expect(result.valid).toBe(false);
		expect(result.errors).toEqual(
			expect.arrayContaining([
				{ field: 'profileId', code: 'REQUIRED' },
				{ field: 'callsign', code: 'REQUIRED' },
				{ field: 'timeOn', code: 'REQUIRED' },
				{ field: 'band', code: 'REQUIRED' }
			])
		);
	});

	it('returns format-specific errors for invalid optional fields', () => {
		const result = validateQSO(
			createQSO({
				callsign: 'BAD',
				time_on: 'not-a-date',
				band: '11m',
				mode: 'LASER',
				grid_square: 'ZZ99',
				rst_sent: '69'
			})
		);

		expect(result.valid).toBe(false);
		expect(result.errors).toEqual(
			expect.arrayContaining([
				{ field: 'callsign', code: 'INVALID_FORMAT' },
				{ field: 'timeOn', code: 'INVALID_FORMAT' },
				{ field: 'band', code: 'INVALID_BAND' },
				{ field: 'mode', code: 'INVALID_MODE' },
				{ field: 'gridSquare', code: 'INVALID_GRID' },
				{ field: 'rstSent', code: 'INVALID_RST' }
			])
		);
	});

	it('skips band and frequency requirements for eyeball QSOs', () => {
		expect(validateQSO(createQSO({ is_eyeball: true, band: undefined, freq: undefined }))).toEqual({
			valid: true,
			errors: []
		});
	});

	it('accepts frequency instead of band for non-eyeball QSOs', () => {
		expect(validateQSO(createQSO({ band: undefined, freq: 14.074 }))).toEqual({
			valid: true,
			errors: []
		});
	});
});

describe('Eyeball validation boundary', () => {
	it('keeps custom radio fields exclusive to Eyeball', () => {
		const qso = createQSO({
			band: '13cm',
			freq: 2400,
			mode: 'QAM/HTTPS',
			rst_sent: 'hello',
			rst_rcvd: 'OK'
		});
		expect(validateQSO({ ...qso, is_eyeball: true }).valid).toBe(true);
		expect(validateQSO(qso).errors.map((e) => e.field)).toEqual([
			'band',
			'mode',
			'rstSent',
			'rstRcvd'
		]);
	});
	it.each([NaN, Infinity, 0, -1])('rejects invalid MHz %s even for Eyeball', (freq) => {
		expect(validateQSO(createQSO({ is_eyeball: true, freq })).errors).toContainEqual({
			field: 'freq',
			code: 'INVALID_FORMAT'
		});
	});
});

describe('QSO end time', () => {
	it.each(['2026-01-15', '2026-02-30T11:00:00Z', '2026-01-15T12:00'])(
		'rejects malformed %s',
		(time_off) => {
			expect(validateQSO(createQSO({ time_off })).errors).toContainEqual({
				field: 'timeOff',
				code: 'INVALID_FORMAT'
			});
		}
	);
	it('compares instants including offsets even for Eyeball', () => {
		expect(
			validateQSO(createQSO({ is_eyeball: true, time_off: '2026-01-15T20:34:55+08:00' })).errors
		).toContainEqual({ field: 'timeOff', code: 'BEFORE_START' });
	});
	it.each(['2026-01-15T20:34:56+08:00', '2026-01-16T00:10:00Z'])('allows %s', (time_off) => {
		expect(validateQSO(createQSO({ time_off })).valid).toBe(true);
	});
});

it('rejects values that would serialize as a null update', () => {
	expect(validateQSO(createQSO({ tx_pwr: NaN })).valid).toBe(false);
});
