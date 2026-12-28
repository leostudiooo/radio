import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import type { QSO, QSOInsert, QSOUpdate } from '$lib/logic/types/qso';
import {
	bulkCreateQSOs,
	createQSO,
	deleteQSO,
	getQSOCallsignHistory,
	getQSOById,
	getQSOs,
	getQSOStats,
	updateQSO
} from './qso';

type QueryResult<T> = { data: T | null; error: Error | null; count?: number | null };
type FilterValue = string | number | boolean;

class SupabaseMockError extends Error {
	readonly code?: string;
	readonly status?: number;

	constructor(message: string, options: { code?: string; status?: number } = {}) {
		super(message);
		this.code = options.code;
		this.status = options.status;
	}
}

class QueryMock<T> {
	inserted?: QSOInsert | QSOInsert[];
	updated?: QSOUpdate;
	deleted = false;
	filters: Array<{ method: string; field: string; value: FilterValue }> = [];
	ordered?: { field: string; ascending: boolean };
	ranged?: { from: number; to: number };
	signal?: AbortSignal;

	constructor(private readonly response: QueryResult<T>) {}

	select = vi.fn((): this => this);
	insert = vi.fn((value: QSOInsert | QSOInsert[]): this => {
		this.inserted = value;
		return this;
	});
	update = vi.fn((value: QSOUpdate): this => {
		this.updated = value;
		return this;
	});
	delete = vi.fn((): this => {
		this.deleted = true;
		return this;
	});
	eq = vi.fn((field: string, value: FilterValue): this => {
		this.filters.push({ method: 'eq', field, value });
		return this;
	});
	ilike = vi.fn((field: string, value: string): this => {
		this.filters.push({ method: 'ilike', field, value });
		return this;
	});
	gte = vi.fn((field: string, value: string): this => {
		this.filters.push({ method: 'gte', field, value });
		return this;
	});
	lte = vi.fn((field: string, value: string): this => {
		this.filters.push({ method: 'lte', field, value });
		return this;
	});
	lt = vi.fn((field: string, value: string): this => {
		this.filters.push({ method: 'lt', field, value });
		return this;
	});
	order = vi.fn((field: string, options: { ascending: boolean }): this => {
		this.ordered = { field, ascending: options.ascending };
		return this;
	});
	range = vi.fn((from: number, to: number): this => {
		this.ranged = { from, to };
		return this;
	});
	abortSignal = vi.fn((signal: AbortSignal): this => {
		this.signal = signal;
		return this;
	});
	single = vi.fn(async (): Promise<QueryResult<T>> => this.response);
	maybeSingle = vi.fn(async (): Promise<QueryResult<T>> => this.response);
	then<TResult1 = QueryResult<T>, TResult2 = never>(
		onfulfilled?: ((value: QueryResult<T>) => TResult1 | PromiseLike<TResult1>) | null,
		onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
	): Promise<TResult1 | TResult2> {
		return Promise.resolve(this.response).then(onfulfilled, onrejected);
	}
}

function createQSOInsert(overrides: Partial<QSOInsert> = {}): QSOInsert {
	return {
		profile_id: 'profile-1',
		callsign: 'K1ABC',
		time_on: '2026-01-15T12:34:56Z',
		band: '20m',
		mode: 'SSB',
		rst_sent: '59',
		rst_rcvd: '57',
		country: 'United States',
		grid_square: 'FN31',
		is_eyeball: false,
		...overrides
	};
}

function createQSORecord(overrides: Partial<QSO> = {}): QSO {
	return {
		...createQSOInsert(),
		id: 'qso-1',
		created_at: '2026-01-15T12:34:56.000Z',
		updated_at: '2026-01-15T12:34:56.000Z',
		...overrides
	};
}

type AnyQueryMock =
	| QueryMock<QSO>
	| QueryMock<QSO[]>
	| QueryMock<{ id: string }>
	| QueryMock<Awaited<ReturnType<typeof getQSOCallsignHistory>>['latest'][]>
	| QueryMock<Array<Pick<QSO, 'callsign' | 'country' | 'grid_square'>>>;

function createSupabase(query: AnyQueryMock | AnyQueryMock[]): SupabaseClient {
	const queries = Array.isArray(query) ? query : [query];
	let index = 0;

	return {
		from: vi.fn(() => queries[Math.min(index++, queries.length - 1)])
	} as unknown as SupabaseClient;
}

describe('QSO data helpers', () => {
	it('resolves frequency before matching and inserting an imported QSO', async () => {
		const lookup = new QueryMock<QSO[]>({ data: [], error: null });
		const write = new QueryMock<QSO>({ data: createQSORecord(), error: null });
		const result = await bulkCreateQSOs(createSupabase([lookup, write]), [
			createQSOInsert({ band: undefined, freq: 14.074 }),
			createQSOInsert()
		]);
		expect(write.inserted).toMatchObject({ band: '20m' });
		expect(result.skippedDuplicates).toHaveLength(1);
	});
	it('creates a validated QSO and returns the inserted row', async () => {
		const qso = createQSORecord();
		const duplicateQuery = new QueryMock<QSO[]>({ data: [], error: null });
		const insertQuery = new QueryMock<QSO>({ data: qso, error: null });
		const supabase = createSupabase([duplicateQuery, insertQuery]);

		await expect(createQSO(supabase, createQSOInsert())).resolves.toEqual(qso);
		expect(supabase.from).toHaveBeenCalledWith('qsos');
		expect(duplicateQuery.filters).toEqual([
			{ method: 'eq', field: 'profile_id', value: 'profile-1' },
			{ method: 'eq', field: 'callsign', value: 'K1ABC' },
			{ method: 'gte', field: 'time_on', value: '2026-01-15T12:24:56.000Z' },
			{ method: 'lte', field: 'time_on', value: '2026-01-15T12:44:56.000Z' }
		]);
		expect(insertQuery.insert).toHaveBeenCalledWith(createQSOInsert());
		expect(insertQuery.select).toHaveBeenCalled();
		expect(insertQuery.single).toHaveBeenCalledOnce();
	});

	it('rejects an exact duplicate QSO before writing to Supabase', async () => {
		const existing = createQSORecord();
		const duplicateQuery = new QueryMock<QSO[]>({ data: [existing], error: null });
		const insertQuery = new QueryMock<QSO>({ data: existing, error: null });
		const supabase = createSupabase([duplicateQuery, insertQuery]);

		await expect(createQSO(supabase, createQSOInsert())).rejects.toMatchObject({
			kind: 'conflict'
		});
		expect(insertQuery.insert).not.toHaveBeenCalled();
	});

	it('rejects invalid QSOs before writing to Supabase', async () => {
		const query = new QueryMock<QSO>({ data: null, error: null });
		const supabase = createSupabase(query);

		await expect(createQSO(supabase, createQSOInsert({ callsign: 'BAD' }))).rejects.toThrow(
			'Invalid QSO'
		);
		expect(query.insert).not.toHaveBeenCalled();
	});

	it('gets paginated QSOs with filters and sorting', async () => {
		const qso = createQSORecord();
		const query = new QueryMock<QSO[]>({ data: [qso], error: null, count: 12 });
		const supabase = createSupabase(query);

		await expect(
			getQSOs(
				supabase,
				{
					callsign: 'K1',
					dateFrom: '2026-01-01',
					dateTo: '2026-01-31',
					band: '20m',
					mode: 'SSB',
					country: 'United States'
				},
				{ field: 'time_on', direction: 'asc' },
				2,
				5
			)
		).resolves.toEqual({ data: [qso], total: 12, page: 2, limit: 5, totalPages: 3 });
		expect(query.filters).toEqual([
			{ method: 'ilike', field: 'callsign', value: '%K1%' },
			{ method: 'gte', field: 'time_on', value: '2026-01-01T00:00:00Z' },
			{ method: 'lt', field: 'time_on', value: '2026-02-01T00:00:00Z' },
			{ method: 'eq', field: 'band', value: '20m' },
			{ method: 'eq', field: 'mode', value: 'SSB' },
			{ method: 'eq', field: 'country', value: 'United States' }
		]);
		expect(query.order).toHaveBeenNthCalledWith(1, 'time_on', { ascending: true });
		expect(query.ordered).toEqual({ field: 'id', ascending: true });
		expect(query.ranged).toEqual({ from: 5, to: 9 });
	});

	it('gets exact callsign history with the latest structured QSO', async () => {
		const latest = createQSORecord({ callsign: 'BY4WNG', freq: 14.27, mode: 'SSB', band: '20m' });
		const query = new QueryMock({ data: [latest], error: null, count: 3 });

		await expect(
			getQSOCallsignHistory(createSupabase(query), 'profile-1', ' by4wng ')
		).resolves.toEqual({
			callsign: 'BY4WNG',
			total: 3,
			latest
		});
		expect(query.select).toHaveBeenCalledWith(expect.any(String), { count: 'exact' });
		expect(query.filters).toEqual([
			{ method: 'eq', field: 'profile_id', value: 'profile-1' },
			{ method: 'eq', field: 'callsign', value: 'BY4WNG' }
		]);
		expect(query.ordered).toEqual({ field: 'time_on', ascending: false });
		expect(query.ranged).toEqual({ from: 0, to: 0 });
	});

	it('skips callsign history queries for too-short callsigns', async () => {
		const query = new QueryMock<QSO[]>({ data: [], error: null });

		await expect(getQSOCallsignHistory(createSupabase(query), 'profile-1', 'BA')).resolves.toEqual({
			callsign: 'BA',
			total: 0,
			latest: null
		});
		expect(query.select).not.toHaveBeenCalled();
	});

	it('gets a QSO by id and returns null when not found', async () => {
		const qso = createQSORecord();
		const foundQuery = new QueryMock<QSO>({ data: qso, error: null });
		const missingQuery = new QueryMock<QSO>({ data: null, error: null });

		await expect(getQSOById(createSupabase(foundQuery), 'qso-1')).resolves.toEqual(qso);
		expect(foundQuery.eq).toHaveBeenCalledWith('id', 'qso-1');
		await expect(getQSOById(createSupabase(missingQuery), 'missing')).resolves.toBeNull();
	});

	it('updates a QSO and returns the updated row', async () => {
		const updated = createQSORecord({ callsign: 'N0CALL' });
		const query = new QueryMock<QSO>({ data: updated, error: null });
		const supabase = createSupabase(query);

		await expect(updateQSO(supabase, 'qso-1', { callsign: 'N0CALL' })).resolves.toEqual(updated);
		expect(query.update).toHaveBeenCalledWith({ callsign: 'N0CALL' });
		expect(query.eq).toHaveBeenCalledWith('id', 'qso-1');
	});

	it('rejects updates when no visible row was changed', async () => {
		const query = new QueryMock<QSO>({ data: null, error: null });

		await expect(
			updateQSO(createSupabase(query), 'missing', { callsign: 'N0CALL' })
		).rejects.toMatchObject({ kind: 'not-found' });
	});

	it('deletes a QSO by id', async () => {
		const query = new QueryMock<{ id: string }>({ data: { id: 'qso-1' }, error: null });
		const supabase = createSupabase(query);

		await expect(deleteQSO(supabase, 'qso-1')).resolves.toBe('qso-1');
		expect(query.delete).toHaveBeenCalledOnce();
		expect(query.eq).toHaveBeenCalledWith('id', 'qso-1');
	});

	it('rejects deletion when no visible row was deleted', async () => {
		const query = new QueryMock<{ id: string }>({ data: null, error: null });
		await expect(deleteQSO(createSupabase(query), 'missing')).rejects.toMatchObject({
			kind: 'not-found'
		});
	});

	it('bulk creates QSOs and reports per-record errors', async () => {
		const qso = createQSORecord();
		const duplicateQuery = new QueryMock<QSO[]>({ data: [], error: null });
		const insertQuery = new QueryMock<QSO>({ data: qso, error: null });
		const supabase = createSupabase([duplicateQuery, insertQuery]);
		const invalid = createQSOInsert({ callsign: 'BAD' });

		await expect(bulkCreateQSOs(supabase, [createQSOInsert(), invalid])).resolves.toEqual({
			success: [qso],
			skippedDuplicates: [],
			possibleDuplicates: [],
			errors: [{ qso: invalid, error: 'Invalid QSO: callsign:INVALID_FORMAT', kind: 'validation' }]
		});
	});

	it('bulk create applies the current profile id before validation and insert', async () => {
		const qso = createQSORecord();
		const duplicateQuery = new QueryMock<QSO[]>({ data: [], error: null });
		const insertQuery = new QueryMock<QSO>({ data: qso, error: null });
		const supabase = createSupabase([duplicateQuery, insertQuery]);
		const imported = createQSOInsert({
			profile_id: '',
			mode: 'FT8',
			rst_sent: '-9',
			rst_rcvd: '+05'
		});

		await expect(bulkCreateQSOs(supabase, [imported], { profileId: 'profile-1' })).resolves.toEqual(
			{ success: [qso], skippedDuplicates: [], possibleDuplicates: [], errors: [] }
		);
		expect(insertQuery.insert).toHaveBeenCalledWith({ ...imported, profile_id: 'profile-1' });
	});

	it('bulk create skips exact duplicates already in the log', async () => {
		const existing = createQSORecord();
		const duplicateQuery = new QueryMock<QSO[]>({ data: [existing], error: null });
		const insertQuery = new QueryMock<QSO>({ data: existing, error: null });
		const supabase = createSupabase([duplicateQuery, insertQuery]);

		await expect(bulkCreateQSOs(supabase, [createQSOInsert()])).resolves.toEqual({
			success: [],
			skippedDuplicates: [
				{
					qso: createQSOInsert(),
					matches: [{ qso: existing, reasons: ['same-profile-callsign-time-band'], timeDeltaMs: 0 }]
				}
			],
			possibleDuplicates: [],
			errors: []
		});
		expect(insertQuery.insert).not.toHaveBeenCalled();
	});

	it('bulk create reports possible duplicates but still imports them', async () => {
		const existing = createQSORecord({ id: 'qso-existing', time_on: '2026-01-15T12:32:00Z' });
		const inserted = createQSORecord({ id: 'qso-new' });
		const duplicateQuery = new QueryMock<QSO[]>({ data: [existing], error: null });
		const insertQuery = new QueryMock<QSO>({ data: inserted, error: null });
		const supabase = createSupabase([duplicateQuery, insertQuery]);

		await expect(bulkCreateQSOs(supabase, [createQSOInsert()])).resolves.toEqual({
			success: [inserted],
			skippedDuplicates: [],
			possibleDuplicates: [
				{
					qso: createQSOInsert(),
					matches: [
						{
							qso: existing,
							reasons: ['same-callsign-band-mode-near-time'],
							timeDeltaMs: 176000
						}
					]
				}
			],
			errors: []
		});
		expect(insertQuery.insert).toHaveBeenCalledWith(createQSOInsert());
	});

	it('bulk create treats insert conflicts as exact duplicates from a race', async () => {
		const conflict = new SupabaseMockError('duplicate key', { code: '23505' });
		const duplicateQuery = new QueryMock<QSO[]>({ data: [], error: null });
		const insertQuery = new QueryMock<QSO>({ data: null, error: conflict });
		const supabase = createSupabase([duplicateQuery, insertQuery]);

		await expect(bulkCreateQSOs(supabase, [createQSOInsert()])).resolves.toEqual({
			success: [],
			skippedDuplicates: [{ qso: createQSOInsert(), matches: [] }],
			possibleDuplicates: [],
			errors: []
		});
	});

	it('bulk create surfaces duplicate lookup failures as record errors', async () => {
		const lookupError = new SupabaseMockError('duplicate lookup failed', { status: 500 });
		const duplicateQuery = new QueryMock<QSO[]>({ data: null, error: lookupError });
		const insertQuery = new QueryMock<QSO>({ data: createQSORecord(), error: null });
		const supabase = createSupabase([duplicateQuery, insertQuery]);

		await expect(bulkCreateQSOs(supabase, [createQSOInsert()])).resolves.toEqual({
			success: [],
			skippedDuplicates: [],
			possibleDuplicates: [],
			errors: [
				{
					qso: createQSOInsert(),
					error: 'duplicate lookup failed',
					kind: 'server'
				}
			]
		});
		expect(insertQuery.insert).not.toHaveBeenCalled();
	});

	it('computes aggregate QSO statistics', async () => {
		const rows = [
			createQSORecord({ callsign: 'K1ABC', country: 'United States', grid_square: 'FN31' }),
			createQSORecord({
				id: 'qso-2',
				callsign: 'K1ABC',
				country: 'United States',
				grid_square: 'FN31'
			}),
			createQSORecord({ id: 'qso-3', callsign: 'JA1ABC', country: 'Japan', grid_square: 'PM95' })
		];
		const query = new QueryMock<Array<Pick<QSO, 'callsign' | 'country' | 'grid_square'>>>({
			data: rows,
			error: null,
			count: 3
		});

		await expect(getQSOStats(createSupabase(query))).resolves.toEqual({
			totalQSOs: 3,
			uniqueCallsigns: 2,
			uniqueCountries: 2,
			uniqueGrids: 2
		});
	});

	it('throws Supabase errors from CRUD operations', async () => {
		const error = new Error('Database failed');
		const duplicateQuery = new QueryMock<QSO[]>({ data: [], error: null });
		const createQuery = new QueryMock<QSO>({ data: null, error });
		const updateQuery = new QueryMock<QSO>({ data: null, error });
		const supabase = createSupabase([duplicateQuery, createQuery, updateQuery]);

		await expect(createQSO(supabase, createQSOInsert())).rejects.toThrow('Database failed');
		await expect(updateQSO(supabase, 'qso-1', { callsign: 'N0CALL' })).rejects.toThrow(
			'Database failed'
		);
	});
});
