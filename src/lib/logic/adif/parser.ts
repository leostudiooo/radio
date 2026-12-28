import type { QSOInsert } from '$lib/logic/types/qso';
import { isValid, parseISO } from 'date-fns';
import { ADIF_TO_DB_MAP } from './fields';

type MutableQSOInsert = Partial<QSOInsert>;

const NUMERIC_FIELDS = new Set<keyof QSOInsert>([
	'freq',
	'tx_pwr',
	'dxcc',
	'cq_zone',
	'itu_zone',
	'ant_az',
	'ant_el',
	'distance',
	'latitude',
	'longitude'
]);

const EYEBALL_FLAG_FIELDS = new Set(['EYE_QSO', 'IS_EYEBALL', 'EYEBALL']);

const SPECIAL_DATE_FIELDS = new Set(['QSO_DATE', 'TIME_ON', 'QSO_DATE_OFF', 'TIME_OFF']);

function bodyAfterHeader(content: string): string {
	const headerEnd = content.search(/<EOH>/i);

	if (headerEnd === -1) {
		return content;
	}

	return content.slice(headerEnd + '<EOH>'.length);
}

function normalizeDate(value: string): string {
	const trimmed = value.trim();

	if (/^\d{8}$/.test(trimmed)) {
		return `${trimmed.slice(0, 4)}-${trimmed.slice(4, 6)}-${trimmed.slice(6, 8)}`;
	}

	return trimmed;
}

function normalizeTime(value: string): string {
	const trimmed = value.trim();

	if (/^\d{4}$/.test(trimmed)) {
		return `${trimmed.slice(0, 2)}:${trimmed.slice(2, 4)}:00`;
	}

	if (/^\d{6}$/.test(trimmed)) {
		return `${trimmed.slice(0, 2)}:${trimmed.slice(2, 4)}:${trimmed.slice(4, 6)}`;
	}

	return trimmed;
}

function combineDateTime(date: string, time: string): string {
	const timestamp = `${date}T${time}Z`;
	if (
		!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\dZ$/.test(timestamp) ||
		!isValid(parseISO(timestamp))
	) {
		throw new Error('Invalid ADIF date/time: ' + timestamp);
	}
	return timestamp;
}

function numericValue(value: string): number | undefined {
	if (!value.trim()) return undefined;
	const parsed = Number(value.trim());

	return Number.isFinite(parsed) ? parsed : undefined;
}

function booleanFlag(value: string): boolean {
	return ['1', 'T', 'TRUE', 'Y', 'YES'].includes(value.trim().toUpperCase());
}

function assignGenericField(
	qso: MutableQSOInsert,
	dbField: keyof QSOInsert,
	rawValue: string
): void {
	if (rawValue.length === 0) {
		return;
	}

	if (NUMERIC_FIELDS.has(dbField)) {
		const value = numericValue(rawValue);

		if (value === undefined) {
			if (dbField === 'freq' || dbField === 'tx_pwr') throw new Error('Invalid ' + dbField);
			return;
		}

		switch (dbField) {
			case 'freq':
				qso.freq = value;
				break;
			case 'tx_pwr':
				qso.tx_pwr = value;
				break;
			case 'dxcc':
				qso.dxcc = value;
				break;
			case 'cq_zone':
				qso.cq_zone = value;
				break;
			case 'itu_zone':
				qso.itu_zone = value;
				break;
			case 'ant_az':
				qso.ant_az = value;
				break;
			case 'ant_el':
				qso.ant_el = value;
				break;
			case 'distance':
				qso.distance = value;
				break;
			case 'latitude':
				qso.latitude = value;
				break;
			case 'longitude':
				qso.longitude = value;
				break;
		}

		return;
	}

	const value = rawValue.trim();

	switch (dbField) {
		case 'callsign':
			qso.callsign = value.toUpperCase();
			break;
		case 'band':
			qso.band = value;
			break;
		case 'mode':
			qso.mode = value;
			break;
		case 'submode':
			qso.submode = value.toUpperCase();
			break;
		case 'rst_sent':
			qso.rst_sent = value;
			break;
		case 'rst_rcvd':
			qso.rst_rcvd = value;
			break;
		case 'name':
			qso.name = value;
			break;
		case 'qth':
			qso.qth = value;
			break;
		case 'grid_square':
			qso.grid_square = value.toUpperCase();
			break;
		case 'comment':
			qso.comment = value;
			break;
		case 'country':
			qso.country = value;
			break;
		case 'cont':
			qso.cont = value.toUpperCase();
			break;
		case 'qsl_sent':
			qso.qsl_sent = value.toUpperCase();
			break;
		case 'qsl_sent_via':
			qso.qsl_sent_via = value;
			break;
		case 'qsl_rcvd':
			qso.qsl_rcvd = value.toUpperCase();
			break;
		case 'qsl_rcvd_via':
			qso.qsl_rcvd_via = value;
			break;
		case 'lotw_qsl_sent':
			qso.lotw_qsl_sent = value.toUpperCase();
			break;
		case 'lotw_qsl_rcvd':
			qso.lotw_qsl_rcvd = value.toUpperCase();
			break;
		case 'eqsl_qsl_sent':
			qso.eqsl_qsl_sent = value.toUpperCase();
			break;
		case 'eqsl_qsl_rcvd':
			qso.eqsl_qsl_rcvd = value.toUpperCase();
			break;
		case 'prop_mode':
			qso.prop_mode = value.toUpperCase();
			break;
		case 'sat_name':
			qso.sat_name = value;
			break;
		case 'operator':
			qso.operator = value.toUpperCase();
			break;
	}
}

function parseRecord(record: string): QSOInsert {
	const qso: QSOInsert = { profile_id: '', is_eyeball: false, callsign: '', time_on: '' };
	let offset = 0;
	const dates = new Map<string, string>();

	while (offset < record.length) {
		const nextStart = record.indexOf('<', offset);

		if (nextStart === -1) {
			break;
		}

		const nextEnd = record.indexOf('>', nextStart + 1);

		if (nextEnd === -1) {
			throw new Error('Malformed ADIF field: missing closing bracket.');
		}

		const descriptor = record.slice(nextStart + 1, nextEnd).trim();
		const [rawName, rawLength] = descriptor.split(':');
		const fieldName = rawName?.trim().toUpperCase();
		const length = Number(rawLength);

		if (
			!fieldName ||
			!/^\d+$/.test(rawLength?.trim() ?? '') ||
			!Number.isSafeInteger(length) ||
			length < 0
		) {
			throw new Error(`Malformed ADIF field descriptor: <${descriptor}>.`);
		}

		const valueStart = nextEnd + 1;
		const valueEnd = valueStart + length;

		if (valueEnd > record.length) {
			throw new Error(`Malformed ADIF field ${fieldName}: declared length exceeds record.`);
		}

		const value = record.slice(valueStart, valueEnd);

		if (SPECIAL_DATE_FIELDS.has(fieldName)) {
			dates.set(fieldName, value);
		} else {
			const mappedField = ADIF_TO_DB_MAP[fieldName] as keyof QSOInsert | undefined;

			if (mappedField) {
				assignGenericField(qso, mappedField, value);
			} else if (EYEBALL_FLAG_FIELDS.has(fieldName) && booleanFlag(value)) {
				qso.is_eyeball = true;
			}
		}

		offset = valueEnd;
	}

	if (qso.prop_mode === 'EYE') {
		qso.is_eyeball = true;
	}

	// The Eyeball flag can follow BAND and MODE in the record.
	if (!qso.is_eyeball) {
		if (qso.band) qso.band = qso.band.toLowerCase();
		if (qso.mode) qso.mode = qso.mode.toUpperCase();
	}

	const date = normalizeDate(dates.get('QSO_DATE') ?? '');
	const time = normalizeTime(dates.get('TIME_ON') ?? '');
	const missing = [!date && 'QSO_DATE', !time && 'TIME_ON'].filter(Boolean);
	if (missing.length) throw new Error('Missing ' + missing.join(', '));
	qso.time_on = combineDateTime(date, time);
	if (dates.has('TIME_OFF')) {
		const dateOff = normalizeDate(dates.get('QSO_DATE_OFF') ?? date);
		qso.time_off = combineDateTime(dateOff, normalizeTime(dates.get('TIME_OFF') ?? ''));
		if (qso.time_off < qso.time_on) throw new Error('TIME_OFF < TIME_ON');
	}
	if (!qso.callsign) throw new Error('Missing CALL');
	return qso;
}

export function parseADIFWithReport(content: string) {
	const records: { recordNumber: number; qso: QSOInsert }[] = [];
	const errors: { recordNumber: number; message: string }[] = [];
	const parts = bodyAfterHeader(content).split(/<EOR>/i);
	for (const [index, record] of parts.entries()) {
		if (index === parts.length - 1 && !record.trim()) break;
		const recordNumber = index + 1;
		try {
			records.push({ recordNumber, qso: parseRecord(record) });
		} catch (error) {
			if (!(error instanceof Error)) throw error;
			errors.push({ recordNumber, message: error.message });
		}
	}
	return { records, errors };
}

// Callers accepting partial files must consume the per-record report.
export function parseADIF(content: string): QSOInsert[] {
	const { records, errors } = parseADIFWithReport(content);
	if (errors.length) throw new Error(`#${errors[0].recordNumber}: ${errors[0].message}`);
	return records.map(({ qso }) => qso);
}
