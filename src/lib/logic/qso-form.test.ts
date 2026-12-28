import { describe, expect, it } from 'vitest';
import { buildQSOUpdate, composeTimestamp, splitTimestamp } from './qso-form';

describe('QSO form', () => {
	const base = {
		profile_id: 'owner',
		callsign: 'K1ABC',
		time_on: '2026-01-15T23:30:00Z',
		is_eyeball: true
	};
	it('clears only explicit empty fields and keeps hidden data and ownership intact', () => {
		expect(
			buildQSOUpdate(
				{
					...base,
					qth: 'X',
					comment: 'note',
					freq: 2400,
					time_off: '2026-01-16T00:00:00Z',
					qsl_rcvd: 'Y',
					mode: 'QAM/HTTPS'
				},
				{
					...base,
					profile_id: 'other',
					comment: undefined,
					freq: undefined,
					time_off: undefined,
					mode: 'QAM/HTTPS',
					tx_pwr: 0
				}
			)
		).toEqual({ comment: null, freq: null, time_off: null, tx_pwr: 0 });
	});
	it('renders offset timestamps in UTC', () => {
		expect(splitTimestamp('2026-01-16T07:30:00+08:00', false)).toEqual({
			date: '2026-01-15',
			time: '23:30'
		});
	});
	it('keeps the local calendar date when backdating an end time', () => {
		const start = splitTimestamp(composeTimestamp('2023-01-04', '00:05', true), true);
		const end = composeTimestamp(start.date, '00:15', true);
		expect(splitTimestamp(end, true)).toEqual({ date: '2023-01-04', time: '00:15' });
		expect(end).toMatch(/:00Z$/);
	});
	it('keeps the other input while a required part is empty', () => {
		expect(splitTimestamp(composeTimestamp('2026-01-01', '', true), true)).toEqual({
			date: '2026-01-01',
			time: ''
		});
	});
});
