import type { Equipment } from '$lib/logic/types/equipment';
import type { QSO } from '$lib/logic/types/qso';
import { bandFromFrequency } from '$lib/logic/utils';

export type LogMode = 'quick' | 'standard';

export const QUICK_RST_VALUES = ['59', '57', '55', '46'];
export const FALLBACK_FM_FREQUENCIES = [
	'430.61',
	'438',
	'431.7625',
	'431.7525',
	'438.5',
	'145.775'
];

export type QuickDefaultFields = {
	logMode: LogMode;
	band: string;
	mode: string;
	rstSent: string;
	rstRcvd: string;
	power: string;
};

export interface QuickFrequencyOption {
	freq: string;
	band?: string;
	mode?: string;
}

const HF_BANDS = new Set(['160m', '80m', '60m', '40m', '30m', '20m', '17m', '15m', '12m', '10m']);

export function initialQuickDefaults(formMode: 'create' | 'edit'): QuickDefaultFields {
	const quick = formMode === 'create';

	return {
		logMode: quick ? 'quick' : 'standard',
		band: quick ? '70cm' : '',
		mode: quick ? 'FM' : '',
		rstSent: quick ? '59' : '',
		rstRcvd: quick ? '59' : '',
		power: quick ? '5' : ''
	};
}

export function applyQuickModeDefaults(fields: QuickDefaultFields): QuickDefaultFields {
	return {
		...fields,
		logMode: 'quick',
		mode: fields.mode || 'FM',
		band: fields.band || '70cm',
		rstSent: fields.rstSent || '59',
		rstRcvd: fields.rstRcvd || '59',
		power: fields.power || '5'
	};
}

function frequencyKey(value: string | number): string {
	const frequency = typeof value === 'number' ? value : Number.parseFloat(value);

	return Number.isFinite(frequency) ? String(frequency) : String(value).trim();
}

export function defaultModeForBand(band: string | undefined): string | undefined {
	if (!band) return undefined;

	return HF_BANDS.has(band) ? 'SSB' : 'FM';
}

export function recentModeForBand(recentQSOs: QSO[], band: string | undefined): string | undefined {
	if (!band) return undefined;

	return recentQSOs.find((qso) => qso.band === band && qso.mode)?.mode;
}

export function modeForFrequency(recentQSOs: QSO[], value: string | number): string | undefined {
	const key = frequencyKey(value);
	const recentOnFrequency = recentQSOs.find(
		(qso) => qso.freq != null && frequencyKey(qso.freq) === key
	);
	if (recentOnFrequency?.mode) return recentOnFrequency.mode;

	const band = bandFromFrequency(value);

	return recentModeForBand(recentQSOs, band) ?? defaultModeForBand(band);
}

export function recentFrequencyOptions(recentQSOs: QSO[]): QuickFrequencyOption[] {
	const values: QuickFrequencyOption[] = [];
	const seen = new Set<string>();

	for (const qso of recentQSOs) {
		const value = qso.freq != null ? String(qso.freq) : '';
		const key = frequencyKey(value);
		if (value && !seen.has(key)) {
			seen.add(key);
			values.push({ freq: value, band: qso.band, mode: qso.mode });
		}
	}

	for (const value of FALLBACK_FM_FREQUENCIES) {
		const key = frequencyKey(value);
		if (!seen.has(key)) {
			seen.add(key);
			values.push({ freq: value, band: bandFromFrequency(value), mode: 'FM' });
		}
	}

	return values.slice(0, 8);
}

export function powerOptions(recentQSOs: QSO[]): string[] {
	const values: string[] = [];

	for (const qso of recentQSOs) {
		const value = qso.tx_pwr != null ? String(qso.tx_pwr) : '';
		if (value && !values.includes(value)) {
			values.push(value);
		}
	}

	for (const value of ['5', '2']) {
		if (!values.includes(value)) {
			values.push(value);
		}
	}

	return values.slice(0, 5);
}

export function activeRigOptions(activeEquipment: Equipment[]): string[] {
	return activeEquipment.filter((item) => item.type !== 'antenna').map((item) => item.name);
}

export function activeAntennaOptions(activeEquipment: Equipment[]): string[] {
	return activeEquipment.filter((item) => item.type === 'antenna').map((item) => item.name);
}

export function activeEquipmentDefaults(activeEquipment: Equipment[]) {
	return {
		rig: activeRigOptions(activeEquipment)[0] ?? '',
		antenna: activeAntennaOptions(activeEquipment)[0] ?? ''
	};
}
