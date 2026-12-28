import { withDeadline, DATABASE_READ_DEADLINE_MS, DATABASE_WRITE_DEADLINE_MS } from './deadline';
import type { SupabaseClient } from '@supabase/supabase-js';
import { toAppError } from '$lib/logic/errors';

const CROCKFORD_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const MAX_CODE_ATTEMPTS = 8;

export interface PublicQSOInfo {
	id: string;
	callsign: string;
	time_on: string;
	band?: string;
	mode?: string;
	rst_sent?: string;
	rst_rcvd?: string;
	verified_at?: string;
}

export interface QSOConfirmation {
	alreadyVerified: boolean;
	qso: PublicQSOInfo;
}

type RandomValues = (values: Uint8Array<ArrayBuffer>) => Uint8Array<ArrayBuffer>;

interface VerificationRow extends PublicQSOInfo {
	already_verified?: boolean;
}

export function normalizeVerificationCode(code: string): string {
	return code.replaceAll('-', '').toUpperCase();
}

export function formatVerificationCode(code: string): string {
	const normalized = normalizeVerificationCode(code);
	return `${normalized.slice(0, 4)}-${normalized.slice(4)}`;
}

function firstRow(data: unknown): VerificationRow | null {
	if (!Array.isArray(data) || data.length === 0) return null;
	return data[0] as VerificationRow;
}

function publicQSOFromRow(row: VerificationRow): PublicQSOInfo {
	return {
		id: row.id,
		callsign: row.callsign,
		time_on: row.time_on,
		band: row.band ?? undefined,
		mode: row.mode ?? undefined,
		rst_sent: row.rst_sent ?? undefined,
		rst_rcvd: row.rst_rcvd ?? undefined,
		verified_at: row.verified_at ?? undefined
	};
}

export function generateVerificationCode(
	randomValues: RandomValues = (values) => crypto.getRandomValues(values)
): string {
	const bytes = randomValues(new Uint8Array(new ArrayBuffer(8)));
	const raw = Array.from(bytes, (byte) => CROCKFORD_ALPHABET[byte & 31]).join('');
	return formatVerificationCode(raw);
}

export async function markQSOSentWithCode(
	supabase: SupabaseClient,
	qsoId: string,
	codeGenerator: () => string = generateVerificationCode,
	signal?: AbortSignal
): Promise<{ code: string }> {
	return withDeadline(
		'issue QSO verification code',
		DATABASE_WRITE_DEADLINE_MS,
		async (operationSignal) => {
			for (let attempt = 0; attempt < MAX_CODE_ATTEMPTS; attempt += 1) {
				operationSignal.throwIfAborted();
				const displayCode = codeGenerator();
				const storedCode = normalizeVerificationCode(displayCode);
				const { data, error } = await supabase
					.rpc('issue_qso_verification_code', {
						p_qso_id: qsoId,
						p_code: storedCode
					})
					.abortSignal(operationSignal);

				if (error?.code === '23505') continue;
				if (error) throw toAppError(error, 'issue QSO verification code');

				const savedCode = typeof data === 'string' ? data : null;
				if (savedCode) {
					return { code: formatVerificationCode(savedCode) };
				}
			}

			throw new Error('Unable to generate a unique verification code');
		},
		signal
	);
}

export async function getQSOAdminVerificationCode(
	supabase: SupabaseClient,
	qsoId: string,
	signal?: AbortSignal
): Promise<string | null> {
	const { data, error } = await withDeadline(
		'get_admin_qso_verification_code',
		DATABASE_READ_DEADLINE_MS,
		(operationSignal) =>
			supabase
				.rpc('get_admin_qso_verification_code', {
					p_qso_id: qsoId
				})
				.abortSignal(operationSignal),
		signal
	);

	if (error) throw toAppError(error, 'load QSO verification code');
	const code = typeof data === 'string' ? data : null;
	return code ? formatVerificationCode(code) : null;
}

export async function getQSOByVerificationCode(
	supabase: SupabaseClient,
	code: string,
	signal?: AbortSignal
): Promise<PublicQSOInfo | null> {
	const { data, error } = await withDeadline(
		'get_qso_by_verification_code',
		DATABASE_READ_DEADLINE_MS,
		(operationSignal) =>
			supabase
				.rpc('get_qso_by_verification_code', {
					code_input: normalizeVerificationCode(code)
				})
				.abortSignal(operationSignal),
		signal
	);

	if (error) throw toAppError(error, 'load QSO by verification code');
	const row = firstRow(data);
	return row ? publicQSOFromRow(row) : null;
}

export async function confirmQSOByCode(
	supabase: SupabaseClient,
	code: string,
	signal?: AbortSignal
): Promise<QSOConfirmation | null> {
	const { data, error } = await withDeadline(
		'confirm_qso_by_code',
		DATABASE_WRITE_DEADLINE_MS,
		(operationSignal) =>
			supabase
				.rpc('confirm_qso_by_code', {
					code_input: normalizeVerificationCode(code)
				})
				.abortSignal(operationSignal),
		signal
	);

	if (error) throw toAppError(error, 'confirm QSO');
	const row = firstRow(data);
	if (!row) return null;

	return {
		alreadyVerified: Boolean(row.already_verified),
		qso: publicQSOFromRow(row)
	};
}
