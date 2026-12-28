/**
 * Client helper for callsign lookup via CF Pages Function.
 * Lives in logic layer — no UI or Svelte dependencies.
 */

export interface CallsignInfo {
	callsign: string;
	name?: string;
	address?: string;
	grid_square?: string;
	dxcc?: number;
	country?: string;
	cq_zone?: number;
	itu_zone?: number;
	lat?: number;
	lon?: number;
}

export type CallsignLookupResult =
	| { status: 'found'; data: CallsignInfo }
	| { status: 'not-found' }
	| { status: 'invalid' }
	| { status: 'unavailable'; error: import('$lib/logic/errors').AppError };

import { HTTP_DEADLINE_MS, withDeadline } from '$lib/logic/deadline';
import { toAppError } from '$lib/logic/errors';

export async function lookupCallsign(
	callsign: string,
	signal?: AbortSignal
): Promise<CallsignLookupResult> {
	const normalized = callsign.trim().toUpperCase();

	if (normalized.length < 3 || normalized.length > 20) {
		return { status: 'invalid' };
	}

	try {
		return await withDeadline<CallsignLookupResult>(
			'lookup callsign',
			HTTP_DEADLINE_MS,
			async (deadlineSignal) => {
				const response = await fetch(`/api/callsign/${encodeURIComponent(normalized)}`, {
					signal: deadlineSignal
				});
				if (response.status === 404) return { status: 'not-found' };
				if (response.status === 400) return { status: 'invalid' };
				if (response.status === 504) throw { code: 'TIMEOUT' };
				if (!response.ok)
					throw {
						status: response.status,
						message: `Callsign lookup failed (HTTP ${response.status})`
					};
				const data: CallsignInfo = await response.json().catch((cause: unknown) => {
					if (cause instanceof SyntaxError)
						throw { status: 502, message: 'Invalid callsign response JSON' };
					throw cause;
				});
				if (typeof data?.callsign !== 'string' || !data.callsign.trim())
					throw { status: 502, message: 'Missing callsign in response' };
				return { status: 'found', data };
			},
			signal
		);
	} catch (error) {
		return { status: 'unavailable', error: toAppError(error, 'lookup callsign') };
	}
}
