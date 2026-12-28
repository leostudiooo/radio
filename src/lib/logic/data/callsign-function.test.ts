import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const context = {
	request: new Request('https://example.org/api/callsign/BA4VUN'),
	env: { QRZ_USERNAME: 'test', QRZ_PASSWORD: 'test' }
};
const fetcher = vi.fn();
const key = '<Key>session</Key>';
const expired = '<Error>Session Expired</Error>';
const found = '<Callsign><call>BA4VUN</call></Callsign>';
async function handler() {
	return (await import('../../../../functions/api/callsign/[[callsign]]')).onRequestGet;
}
beforeEach(() => {
	vi.resetModules();
	vi.stubGlobal('fetch', fetcher.mockReset());
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});
it.each([
	['<Error>Not Found: BA4VUN</Error>', 404],
	['<Error>Subscription required</Error>', 502],
	[expired, 502],
	['<html>error</html>', 502],
	[found, 200]
] as const)('handles retry result %s', async (xml, status) => {
	for (const body of [key, expired, key, xml]) fetcher.mockResolvedValueOnce(new Response(body));
	expect((await (await handler())(context)).status).toBe(status);
	expect(fetcher).toHaveBeenCalledTimes(4);
});
it('bounds a stalled login and ignores late credentials', async () => {
	const run = await handler();
	vi.useFakeTimers();
	let finish!: (value: Response) => void;
	fetcher.mockReturnValueOnce(
		new Promise((resolve) => {
			finish = resolve;
		})
	);
	const pending = run(context);
	await vi.advanceTimersByTimeAsync(7000);
	expect((await pending).status).toBe(504);
	finish(new Response(key));
	await vi.advanceTimersByTimeAsync(0);
	expect(fetcher).toHaveBeenCalledTimes(1);
	fetcher.mockResolvedValueOnce(new Response(key)).mockResolvedValueOnce(new Response(found));
	expect((await run(context)).status).toBe(200);
	expect(fetcher).toHaveBeenCalledTimes(3);
});
it('shares the deadline through renewal and retry body reading', async () => {
	const run = await handler();
	vi.useFakeTimers();
	fetcher
		.mockImplementationOnce(
			() => new Promise((resolve) => setTimeout(() => resolve(new Response(key)), 4000))
		)
		.mockResolvedValueOnce(new Response(expired))
		.mockResolvedValueOnce(new Response(key))
		.mockResolvedValueOnce({ ok: true, text: () => new Promise(() => {}) });
	const pending = run(context);
	await vi.advanceTimersByTimeAsync(7000);
	expect((await pending).status).toBe(504);
	expect(fetcher.mock.calls[3][1].signal.aborted).toBe(true);
});
it.each([
	[401, 502],
	[404, 502],
	[504, 504]
])('handles login HTTP %i', async (status, expected) => {
	fetcher.mockResolvedValueOnce(new Response('error', { status }));
	expect((await (await handler())(context)).status).toBe(expected);
	expect(fetcher).toHaveBeenCalledTimes(1);
});
