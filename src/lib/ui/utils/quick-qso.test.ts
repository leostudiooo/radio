import { describe, expect, it } from 'vitest';
import type { Equipment } from '$lib/logic/types/equipment';
import type { QSO } from '$lib/logic/types/qso';
import {
	activeEquipmentDefaults,
	applyQuickModeDefaults,
	defaultModeForBand,
	initialQuickDefaults,
	modeForFrequency,
	powerOptions,
	recentFrequencyOptions
} from './quick-qso';

function createQSO(overrides: Partial<QSO> = {}): QSO {
	return {
		id: 'qso-1',
		profile_id: 'profile-1',
		callsign: 'K1ABC',
		time_on: '2026-07-13T12:00:00Z',
		band: '70cm',
		freq: 430.61,
		mode: 'FM',
		rst_sent: '59',
		rst_rcvd: '59',
		tx_pwr: 5,
		is_eyeball: false,
		created_at: '2026-07-13T12:00:00Z',
		updated_at: '2026-07-13T12:00:00Z',
		...overrides
	};
}

function createEquipment(overrides: Partial<Equipment> = {}): Equipment {
	return {
		id: 'eq-1',
		profile_id: 'profile-1',
		name: 'TH-D75',
		type: 'transceiver',
		is_active: true,
		created_at: '2026-07-13T12:00:00Z',
		...overrides
	};
}

describe('Quick QSO helpers', () => {
	it('defaults create mode to handheld FM logging values', () => {
		expect(initialQuickDefaults('create')).toEqual({
			logMode: 'quick',
			band: '70cm',
			mode: 'FM',
			rstSent: '59',
			rstRcvd: '59',
			power: '5'
		});
		expect(initialQuickDefaults('edit')).toMatchObject({
			logMode: 'standard',
			band: '',
			mode: ''
		});
	});

	it('fills blank fields when switching back to Quick mode without overwriting explicit values', () => {
		expect(
			applyQuickModeDefaults({
				logMode: 'standard',
				band: '',
				mode: '',
				rstSent: '',
				rstRcvd: '',
				power: ''
			})
		).toMatchObject({
			logMode: 'quick',
			band: '70cm',
			mode: 'FM',
			rstSent: '59',
			rstRcvd: '59',
			power: '5'
		});
		expect(
			applyQuickModeDefaults({
				logMode: 'standard',
				band: '2m',
				mode: 'AM',
				rstSent: '57',
				rstRcvd: '55',
				power: '2'
			})
		).toMatchObject({
			band: '2m',
			mode: 'AM',
			rstSent: '57',
			rstRcvd: '55',
			power: '2'
		});
	});

	it('builds frequency and power presets from recent QSOs before fallbacks', () => {
		const recent = [
			createQSO({ freq: 439.125, tx_pwr: 10 }),
			createQSO({ id: 'qso-2', freq: 430.61, tx_pwr: 5 }),
			createQSO({ id: 'qso-3', freq: 439.125, tx_pwr: 10 })
		];

		expect(recentFrequencyOptions(recent).slice(0, 3)).toEqual([
			{ freq: '439.125', band: '70cm', mode: 'FM' },
			{ freq: '430.61', band: '70cm', mode: 'FM' },
			{ freq: '438', band: '70cm', mode: 'FM' }
		]);
		expect(powerOptions(recent).slice(0, 3)).toEqual(['10', '5', '2']);
	});

	it('uses recent frequency and band context to choose a mode', () => {
		const recent = [
			createQSO({ freq: 14.27, band: '20m', mode: 'SSB' }),
			createQSO({ id: 'qso-2', freq: 7.05, band: '40m', mode: 'CW' })
		];

		expect(modeForFrequency(recent, '14.270')).toBe('SSB');
		expect(modeForFrequency(recent, '7.1')).toBe('CW');
		expect(defaultModeForBand('20m')).toBe('SSB');
		expect(defaultModeForBand('70cm')).toBe('FM');
	});

	it('selects active rig and antenna defaults from active equipment hints', () => {
		const defaults = activeEquipmentDefaults([
			createEquipment({ name: 'FT-991A' }),
			createEquipment({ id: 'eq-2', name: 'GP antenna', type: 'antenna' })
		]);

		expect(defaults).toEqual({ rig: 'FT-991A', antenna: 'GP antenna' });
	});
});
