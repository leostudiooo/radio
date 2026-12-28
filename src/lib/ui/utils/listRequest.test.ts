import { afterEach, expect, it, vi } from 'vitest';
import { DATABASE_READ_DEADLINE_MS } from '$lib/logic/deadline';
import { listRequest } from './listRequest';

afterEach(() => {
	vi.useRealTimers();
});

it('ignores late success and errors when an effect is replaced', async () => {
	vi.useFakeTimers();
	const success = vi.fn();
	const failure = vi.fn();
	const read = vi.fn(
		(signal: AbortSignal) =>
			new Promise<string>((resolve) => {
				setTimeout(() => resolve(signal.aborted ? 'obsolete' : 'current'), 10);
			})
	);
	const cleanup = listRequest('old', read, success, failure);
	cleanup();
	expect(read.mock.calls[0][0].aborted).toBe(true);
	listRequest('new', read, success, failure);
	await vi.advanceTimersByTimeAsync(10);
	expect(success).toHaveBeenCalledExactlyOnceWith('current');
	expect(failure).not.toHaveBeenCalled();
});

it('drops an already resolved result on unmount', async () => {
	vi.useFakeTimers();
	const success = vi.fn();
	const failure = vi.fn();
	const cleanup = listRequest('cards', async () => [], success, failure);
	await Promise.resolve();
	cleanup();
	await vi.runAllTimersAsync();
	expect(success).not.toHaveBeenCalled();
	expect(failure).not.toHaveBeenCalled();
});

it('reports timeout and failure, allowing a retry without stale writes', async () => {
	vi.useFakeTimers();
	const success = vi.fn();
	const failure = vi.fn();
	let finish!: (value: string) => void;
	const read = vi.fn(
		(signal: AbortSignal) =>
			new Promise<string>((resolve) => {
				expect(signal.aborted).toBe(false);
				finish = resolve;
			})
	);
	listRequest('cards', read, success, failure);
	await vi.advanceTimersByTimeAsync(DATABASE_READ_DEADLINE_MS);
	expect(read.mock.calls[0][0].aborted).toBe(true);
	expect(failure).toHaveBeenCalledWith(expect.objectContaining({ kind: 'timeout' }));
	listRequest(
		'cards',
		async () => {
			throw new Error('offline');
		},
		success,
		failure
	);
	await vi.advanceTimersByTimeAsync(0);
	expect(failure).toHaveBeenCalledTimes(2);
	listRequest('cards', async () => 'retry', success, failure);
	finish('obsolete');
	await vi.runAllTimersAsync();
	expect(success).toHaveBeenCalledExactlyOnceWith('retry');
});
