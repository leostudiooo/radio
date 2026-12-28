import { format, isValid, parseISO } from 'date-fns';
import { resolveQSOBand } from './validation';
import type { QSOInsert, QSOUpdate } from './types/qso';

export function splitTimestamp(value: string, local: boolean) {
	const parsed = parseISO(value);
	// Keep partial native input while the user clears and re-enters one part.
	const wall =
		!/(Z|[+-]\d{2}:?\d{2})$/.test(value) || !isValid(parsed)
			? value
			: local
				? format(parsed, "yyyy-MM-dd'T'HH:mm")
				: parsed.toISOString();
	const [date, time = ''] = wall.split('T');
	return { date, time: time.slice(0, 5) };
}

export function composeTimestamp(date: string, time: string, local: boolean) {
	const wall = date + 'T' + time;
	if (!date || !time) return wall;
	const parsed = parseISO(wall + ':00' + (local ? '' : 'Z'));
	// A skipped wall time during a DST transition must not silently roll forward.
	if (!isValid(parsed) || (local && format(parsed, "yyyy-MM-dd'T'HH:mm") !== wall)) return wall;
	return parsed.toISOString().replace('.000Z', 'Z');
}

export interface QSOFormFields {
	callsign: string;
	timeOn: string;
	timeOff: string;
	band: string;
	freq: string;
	qsoMode: string;
	rstSent: string;
	rstRcvd: string;
	isEyeball: boolean;
	optName: string;
	optQth: string;
	optGrid: string;
	optPower: string;
	optComment: string;
	optPropMode: string;
	optSubmode: string;
	optSatName: string;
	optOperator: string;
	optLatitude: string;
	optLongitude: string;
	optAntAz: string;
	optAntEl: string;
	optDistance: string;
	optDxcc: string;
	optCountry: string;
	optCqZone: string;
	optItuZone: string;
	optCont: string;
	optQslSent: string;
	optQslSentVia: string;
	optQslRcvd: string;
	optQslRcvdVia: string;
	optLotwQslSent: string;
	optLotwQslRcvd: string;
	optEqslQslSent: string;
	optEqslQslRcvd: string;
}

function optionalNumber(value: string) {
	return value.trim() ? Number(value) : undefined;
}

export function buildQSO(profileId: string, form: QSOFormFields): QSOInsert {
	return {
		profile_id: profileId,
		callsign: form.callsign.trim().toUpperCase(),
		time_on: form.timeOn,
		time_off: form.timeOff || undefined,
		band: form.band.trim() || undefined,
		freq: optionalNumber(form.freq),
		mode: form.qsoMode.trim() || undefined,
		rst_sent: form.rstSent || undefined,
		rst_rcvd: form.rstRcvd || undefined,
		is_eyeball: form.isEyeball,
		name: form.optName || undefined,
		qth: form.optQth || undefined,
		grid_square: form.optGrid || undefined,
		tx_pwr: optionalNumber(form.optPower),
		comment: form.optComment || undefined,
		prop_mode: form.optPropMode || undefined,
		submode: form.optSubmode || undefined,
		sat_name: form.optSatName || undefined,
		operator: form.optOperator || undefined,
		latitude: optionalNumber(form.optLatitude),
		longitude: optionalNumber(form.optLongitude),
		ant_az: optionalNumber(form.optAntAz),
		ant_el: optionalNumber(form.optAntEl),
		distance: optionalNumber(form.optDistance),
		dxcc: optionalNumber(form.optDxcc),
		country: form.optCountry || undefined,
		cq_zone: optionalNumber(form.optCqZone),
		itu_zone: optionalNumber(form.optItuZone),
		cont: form.optCont || undefined,
		qsl_sent: form.optQslSent || undefined,
		qsl_sent_via: form.optQslSentVia || undefined,
		qsl_rcvd: form.optQslRcvd || undefined,
		qsl_rcvd_via: form.optQslRcvdVia || undefined,
		lotw_qsl_sent: form.optLotwQslSent || undefined,
		lotw_qsl_rcvd: form.optLotwQslRcvd || undefined,
		eqsl_qsl_sent: form.optEqslQslSent || undefined,
		eqsl_qsl_rcvd: form.optEqslQslRcvd || undefined
	};
}

// Only compare keys actually rendered into the form snapshot. Omitted keys are untouched.
export function buildQSOUpdate(original: QSOInsert, snapshot: QSOInsert): QSOUpdate {
	const changes: QSOUpdate = {};
	if ('band' in snapshot) snapshot = { ...snapshot, band: resolveQSOBand(snapshot) };
	for (const key of Object.keys(snapshot) as (keyof QSOInsert)[]) {
		if (key === 'profile_id') continue;
		const value = snapshot[key] ?? null;
		if (value !== (original[key] ?? null)) Object.assign(changes, { [key]: value });
	}
	return changes;
}
