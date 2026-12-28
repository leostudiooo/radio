import { readAllPages } from './pagination';
import type { SupabaseClient } from '@supabase/supabase-js';
import type {
	PaginatedResult,
	QSO,
	QSOFilter,
	QSOInsert,
	QSOSort,
	QSOStats,
	QSOUpdate
} from '$lib/logic/types/qso';
import {
	DUPLICATE_LOOKUP_WINDOW_MS,
	classifyQSODuplicate,
	resolveQSOBand,
	qsoExactDuplicateKey,
	type QSODuplicateCandidate,
	type QSODuplicateMatch,
	validateQSO
} from '$lib/logic/validation';
import { notFoundError, toAppError } from '$lib/logic/errors';
import { AppError, type RequestErrorKind } from '$lib/logic/errors';
import {
	DATABASE_READ_DEADLINE_MS,
	DATABASE_WRITE_DEADLINE_MS,
	withDeadline
} from '$lib/logic/deadline';

const QSO_COLUMNS =
	'id, profile_id, callsign, time_on, time_off, band, freq, mode, submode, rst_sent, rst_rcvd, tx_pwr, name, qth, grid_square, comment, dxcc, country, cq_zone, itu_zone, cont, qsl_sent, qsl_sent_via, qsl_rcvd, qsl_rcvd_via, lotw_qsl_sent, lotw_qsl_rcvd, eqsl_qsl_sent, eqsl_qsl_rcvd, prop_mode, sat_name, ant_az, ant_el, distance, operator, is_eyeball, latitude, longitude, verified_at, created_at, updated_at';
const DUPLICATE_LOOKUP_COLUMNS = 'id, profile_id, callsign, time_on, band, mode';
const CALLSIGN_HISTORY_COLUMNS =
	'id, callsign, time_on, band, freq, mode, rst_sent, rst_rcvd, tx_pwr, name, qth, grid_square, country, dxcc, cq_zone, itu_zone, cont, latitude, longitude';

export type QSOCallsignHistoryRow = Pick<
	QSO,
	| 'id'
	| 'callsign'
	| 'time_on'
	| 'band'
	| 'freq'
	| 'mode'
	| 'rst_sent'
	| 'rst_rcvd'
	| 'tx_pwr'
	| 'name'
	| 'qth'
	| 'grid_square'
	| 'country'
	| 'dxcc'
	| 'cq_zone'
	| 'itu_zone'
	| 'cont'
	| 'latitude'
	| 'longitude'
>;

export interface QSOCallsignHistory {
	callsign: string;
	total: number;
	latest: QSOCallsignHistoryRow | null;
}

export interface QSODuplicateResult {
	qso: QSOInsert;
	matches: QSODuplicateMatch[];
}

export interface BulkCreateQSOResult {
	success: QSO[];
	skippedDuplicates: QSODuplicateResult[];
	possibleDuplicates: QSODuplicateResult[];
	errors: Array<{
		qso: QSOInsert;
		error: string;
		kind: RequestErrorKind;
	}>;
}

function validationError(qso: QSOInsert): Error | null {
	const result = validateQSO(qso);

	if (result.valid) {
		return null;
	}

	return new AppError(
		'validation',
		'validate QSO',
		`Invalid QSO: ${result.errors.map((error) => `${error.field}:${error.code}`).join(', ')}`
	);
}

function assertValidQSO(qso: QSOInsert): void {
	const error = validationError(qso);

	if (error) {
		throw toAppError(error, 'create QSO');
	}
}

function normalizeCallsign(callsign: string): string {
	return callsign.trim().toUpperCase();
}

async function findDuplicateCandidates(
	supabase: SupabaseClient,
	qso: QSOInsert,
	externalSignal?: AbortSignal
): Promise<QSODuplicateCandidate[]> {
	const timeOn = Date.parse(qso.time_on);

	if (!Number.isFinite(timeOn)) {
		return [];
	}

	const dateFrom = new Date(timeOn - DUPLICATE_LOOKUP_WINDOW_MS).toISOString();
	const dateTo = new Date(timeOn + DUPLICATE_LOOKUP_WINDOW_MS).toISOString();

	const { data, error } = await withDeadline(
		'check QSO duplicates',
		DATABASE_READ_DEADLINE_MS,
		(signal) =>
			supabase
				.from('qsos')
				.select(DUPLICATE_LOOKUP_COLUMNS)
				.eq('profile_id', qso.profile_id)
				.eq('callsign', normalizeCallsign(qso.callsign))
				.gte('time_on', dateFrom)
				.lte('time_on', dateTo)
				.abortSignal(signal),
		externalSignal
	);

	if (error) {
		throw toAppError(error, 'check QSO duplicates');
	}

	return (data ?? []) as QSODuplicateCandidate[];
}

function normalizePage(value: number | undefined): number {
	return Math.max(1, Math.trunc(value ?? 1));
}

function normalizeLimit(value: number | undefined): number {
	return Math.max(1, Math.trunc(value ?? 50));
}

export async function createQSO(
	supabase: SupabaseClient,
	qso: QSOInsert,
	externalSignal?: AbortSignal,
	options: { skipDuplicateCheck?: boolean } = {}
): Promise<QSO> {
	qso = { ...qso, band: resolveQSOBand(qso) };
	assertValidQSO(qso);

	if (!options.skipDuplicateCheck) {
		const duplicate = classifyQSODuplicate(
			qso,
			await findDuplicateCandidates(supabase, qso, externalSignal)
		);

		if (duplicate.status === 'exactDuplicate') {
			throw new AppError('conflict', 'create QSO', 'Duplicate QSO already exists');
		}
	}

	const { data, error } = await withDeadline(
		'create QSO',
		DATABASE_WRITE_DEADLINE_MS,
		(signal) => supabase.from('qsos').insert(qso).select(QSO_COLUMNS).abortSignal(signal).single(),
		externalSignal
	);

	if (error) {
		throw toAppError(error, 'create QSO');
	}

	return data as QSO;
}

function nextDay(dateStr: string): string {
	const [y, m, d] = dateStr.split('-').map(Number);
	const date = new Date(Date.UTC(y, m - 1, d + 1));
	return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
}

function qsoQuery(supabase: SupabaseClient, filter: QSOFilter) {
	let query = supabase.from('qsos').select(QSO_COLUMNS, { count: 'exact' });

	if (filter.callsign) {
		query = query.ilike('callsign', `%${filter.callsign}%`);
	}

	if (filter.dateFrom) {
		query = query.gte('time_on', `${filter.dateFrom}T00:00:00Z`);
	}

	if (filter.dateTo) {
		query = query.lt('time_on', `${nextDay(filter.dateTo)}T00:00:00Z`);
	}

	if (filter.band) {
		query = query.eq('band', filter.band);
	}

	if (filter.mode) {
		query = query.eq('mode', filter.mode);
	}

	if (filter.country) {
		query = query.eq('country', filter.country);
	}

	return query;
}

export function getAllQSOs(supabase: SupabaseClient, filter: QSOFilter = {}, signal?: AbortSignal) {
	return readAllPages<QSO>(
		'export QSOs',
		(from, to, pageSignal) =>
			qsoQuery(supabase, filter)
				.order('time_on', { ascending: false })
				.order('id', { ascending: true })
				.range(from, to)
				.abortSignal(pageSignal),
		signal
	);
}

export async function getQSOs(
	supabase: SupabaseClient,
	filter: QSOFilter = {},
	sort: QSOSort = { field: 'time_on', direction: 'desc' },
	page?: number,
	limit?: number,
	externalSignal?: AbortSignal
): Promise<PaginatedResult<QSO>> {
	const currentPage = normalizePage(page);
	const pageLimit = normalizeLimit(limit);
	const from = (currentPage - 1) * pageLimit;
	const to = from + pageLimit - 1;

	const query = qsoQuery(supabase, filter);
	const { data, error, count } = await withDeadline(
		'list QSOs',
		DATABASE_READ_DEADLINE_MS,
		(signal) =>
			query
				.order(sort.field, { ascending: sort.direction === 'asc' })
				.order('id', { ascending: true })
				.range(from, to)
				.abortSignal(signal),
		externalSignal
	);

	if (error) {
		throw toAppError(error, 'list QSOs');
	}

	const total = count ?? data?.length ?? 0;

	return {
		data: (data ?? []) as QSO[],
		total,
		page: currentPage,
		limit: pageLimit,
		totalPages: Math.ceil(total / pageLimit)
	};
}

export async function getQSOCallsignHistory(
	supabase: SupabaseClient,
	profileId: string,
	callsign: string,
	externalSignal?: AbortSignal
): Promise<QSOCallsignHistory> {
	const normalized = normalizeCallsign(callsign);

	if (!profileId.trim()) {
		throw new AppError('validation', 'load callsign history', 'Profile is required');
	}

	if (normalized.length < 3 || normalized.length > 20) {
		return { callsign: normalized, total: 0, latest: null };
	}

	const { data, error, count } = await withDeadline(
		'load callsign history',
		DATABASE_READ_DEADLINE_MS,
		(signal) =>
			supabase
				.from('qsos')
				.select(CALLSIGN_HISTORY_COLUMNS, { count: 'exact' })
				.eq('profile_id', profileId)
				.eq('callsign', normalized)
				.order('time_on', { ascending: false })
				.range(0, 0)
				.abortSignal(signal),
		externalSignal
	);

	if (error) {
		throw toAppError(error, 'load callsign history');
	}

	const rows = (data ?? []) as QSOCallsignHistoryRow[];

	return {
		callsign: normalized,
		total: count ?? rows.length,
		latest: rows[0] ?? null
	};
}

export async function getQSOById(supabase: SupabaseClient, id: string): Promise<QSO | null> {
	const { data, error } = await withDeadline('load QSO', DATABASE_READ_DEADLINE_MS, (signal) =>
		supabase.from('qsos').select(QSO_COLUMNS).eq('id', id).abortSignal(signal).maybeSingle()
	);

	if (error) {
		throw toAppError(error, 'load QSO');
	}

	return (data as QSO | null) ?? null;
}

export async function updateQSO(
	supabase: SupabaseClient,
	id: string,
	updates: QSOUpdate,
	externalSignal?: AbortSignal
): Promise<QSO> {
	const { data, error } = await withDeadline(
		'update QSO',
		DATABASE_WRITE_DEADLINE_MS,
		(signal) =>
			supabase
				.from('qsos')
				.update(updates)
				.eq('id', id)
				.select(QSO_COLUMNS)
				.abortSignal(signal)
				.maybeSingle(),
		externalSignal
	);

	if (error) {
		throw toAppError(error, 'update QSO');
	}
	if (!data) throw notFoundError('update QSO');

	return data as QSO;
}

export async function deleteQSO(
	supabase: SupabaseClient,
	id: string,
	externalSignal?: AbortSignal
): Promise<string> {
	const { data, error } = await withDeadline(
		'delete QSO',
		DATABASE_WRITE_DEADLINE_MS,
		(signal) =>
			supabase.from('qsos').delete().eq('id', id).select('id').abortSignal(signal).maybeSingle(),
		externalSignal
	);

	if (error) {
		throw toAppError(error, 'delete QSO');
	}
	if (!data) throw notFoundError('delete QSO');
	return String(data.id);
}

export async function bulkCreateQSOs(
	supabase: SupabaseClient,
	qsos: QSOInsert[],
	options: {
		profileId?: string;
		signal?: AbortSignal;
		onProgress?: (processed: number, total: number) => void;
	} = {}
): Promise<BulkCreateQSOResult> {
	const success: QSO[] = [];
	const skippedDuplicates: QSODuplicateResult[] = [];
	const possibleDuplicates: QSODuplicateResult[] = [];
	const errors: Array<{
		qso: QSOInsert;
		error: string;
		kind: RequestErrorKind;
	}> = [];
	const seen = new Set<string>();

	for (const [index, qso] of qsos.entries()) {
		if (options.signal?.aborted) {
			throw new AppError('unknown', 'import ADIF', 'ADIF import cancelled');
		}
		const qsoForCreate = {
			...qso,
			profile_id: options.profileId ?? qso.profile_id,
			band: resolveQSOBand(qso)
		};
		try {
			assertValidQSO(qsoForCreate);

			const importKey = qsoExactDuplicateKey(qsoForCreate);

			if (seen.has(importKey)) {
				skippedDuplicates.push({ qso, matches: [] });
				options.onProgress?.(index + 1, qsos.length);
				continue;
			}

			const duplicate = classifyQSODuplicate(
				qsoForCreate,
				await findDuplicateCandidates(supabase, qsoForCreate, options.signal)
			);

			if (duplicate.status === 'exactDuplicate') {
				seen.add(importKey);
				skippedDuplicates.push({ qso, matches: duplicate.exactMatches });
				options.onProgress?.(index + 1, qsos.length);
				continue;
			}

			if (duplicate.status === 'possibleDuplicate') {
				possibleDuplicates.push({ qso, matches: duplicate.possibleMatches });
			}

			success.push(
				await createQSO(supabase, qsoForCreate, options.signal, { skipDuplicateCheck: true })
			);
			seen.add(importKey);
		} catch (error) {
			const appError = toAppError(error, 'import QSO');

			if (appError.kind === 'conflict') {
				skippedDuplicates.push({ qso, matches: [] });
			} else {
				errors.push({ qso, error: appError.message, kind: appError.kind });
			}
		}
		options.onProgress?.(index + 1, qsos.length);
	}

	return { success, skippedDuplicates, possibleDuplicates, errors };
}

export async function getQSOStats(supabase: SupabaseClient): Promise<QSOStats> {
	const rows = await readAllPages('load QSO statistics', (from, to, signal) =>
		supabase
			.from('qsos')
			.select('id, callsign, country, grid_square', { count: 'exact' })
			.order('id', { ascending: true })
			.range(from, to)
			.abortSignal(signal)
	);
	const callsigns = new Set(rows.map((row) => row.callsign).filter(Boolean));
	const countries = new Set(rows.map((row) => row.country).filter(Boolean));
	const grids = new Set(rows.map((row) => row.grid_square).filter(Boolean));

	return {
		totalQSOs: rows.length,
		uniqueCallsigns: callsigns.size,
		uniqueCountries: countries.size,
		uniqueGrids: grids.size
	};
}
