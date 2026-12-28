import { describe, it, expect, vi, afterEach } from 'vitest';
import { lookupCallsign } from './callsign';

describe('lookupCallsign', () => {
	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
	});

	it('returns callsign info on successful lookup', async () => {
		const mockData = {
			callsign: 'BA4VUN',
			name: 'Test User',
			grid_square: 'OM89',
			country: 'China'
		};

		vi.stubGlobal(
			'fetch',
			vi.fn().mockResolvedValue({
				ok: true,
				json: () => Promise.resolve(mockData)
			})
		);

		const result = await lookupCallsign('BA4VUN');
		expect(result).toEqual({ status: 'found', data: mockData });
		expect(fetch).toHaveBeenCalledWith('/api/callsign/BA4VUN', { signal: expect.any(AbortSignal) });
	});

	it('reports when callsign not found (404)', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn().mockResolvedValue({
				ok: false,
				status: 404
			})
		);

		const result = await lookupCallsign('INVALID');
		expect(result).toEqual({ status: 'not-found' });
	});

	it('reports unavailability on network error', async () => {
		vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Network error')));

		const result = await lookupCallsign('BA4VUN');
		expect(result).toMatchObject({ status: 'unavailable' });
	});

	it('rejects too-short callsign', async () => {
		const result = await lookupCallsign('AB');
		expect(result).toEqual({ status: 'invalid' });
	});

	it('rejects malformed success responses', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn().mockResolvedValue({
				ok: true,
				json: () => Promise.resolve({ error: 'Not found' })
			})
		);

		const result = await lookupCallsign('BA4VUN');
		expect(result).toMatchObject({ status: 'unavailable', error: { kind: 'server' } });
	});

	it('bounds JSON reading and allows retry', async () => {
		vi.useFakeTimers();
		const fetcher = vi
			.fn()
			.mockResolvedValueOnce({ ok: true, json: () => new Promise(() => {}) })
			.mockResolvedValueOnce(Response.json({ callsign: 'BA4VUN' }));
		vi.stubGlobal('fetch', fetcher);
		const result = lookupCallsign('BA4VUN');
		await vi.advanceTimersByTimeAsync(8000);
		expect(await result).toMatchObject({ status: 'unavailable', error: { kind: 'timeout' } });
		expect(fetcher.mock.calls[0][1].signal.aborted).toBe(true);
		expect(await lookupCallsign('BA4VUN')).toMatchObject({ status: 'found' });
	});

	it.each([
		[502, 'server'],
		[504, 'timeout']
	] as const)('classifies HTTP %i', async (status, kind) => {
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status })));
		expect(await lookupCallsign('BA4VUN')).toMatchObject({
			status: 'unavailable',
			error: { kind }
		});
	});

	it('normalizes callsign to uppercase', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn().mockResolvedValue({
				ok: true,
				json: () => Promise.resolve({ callsign: 'BA4VUN' })
			})
		);

		await lookupCallsign('ba4vun');
		expect(fetch).toHaveBeenCalledWith('/api/callsign/BA4VUN', { signal: expect.any(AbortSignal) });
	});
});
