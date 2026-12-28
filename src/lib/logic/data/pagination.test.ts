import { describe, expect, it, vi } from 'vitest';
import { readAllPages } from './pagination';
import { DATABASE_READ_DEADLINE_MS } from '../deadline';

describe('complete paginated reads', () => {
	it.each([0, 1001, 10001])('reads %i records when the API caps pages', async (count) => {
		const rows = Array.from({ length: count }, (_, i) => ({ id: String(i) }));
		expect(
			await readAllPages('export', async (from, to) => ({
				data: rows.slice(from, Math.min(to + 1, from + 123)),
				count,
				error: null
			}))
		).toEqual(rows);
	});
	it.each(['missing', 'duplicate', 'changed', 'failed'])(
		'rejects a %s second page',
		async (kind) => {
			const rows = [{ id: 'a' }];
			await expect(
				readAllPages('export', async (from) => ({
					data: from && kind === 'missing' ? [] : rows,
					count: from && kind === 'changed' ? 3 : 2,
					error: from && kind === 'failed' ? new Error('offline') : null
				}))
			).rejects.toThrow();
		}
	);
	it('aborts a stalled page and allows retry', async () => {
		vi.useFakeTimers();
		try {
			const aborted = vi.fn();
			const pending = readAllPages(
				'export',
				(_, __, signal) => new Promise<never>(() => signal.addEventListener('abort', aborted))
			);
			const rejection = expect(pending).rejects.toMatchObject({ kind: 'timeout' });
			await vi.advanceTimersByTimeAsync(DATABASE_READ_DEADLINE_MS);
			await rejection;
			expect(aborted).toHaveBeenCalledOnce();
			await expect(
				readAllPages('export', async () => ({ data: [], count: 0, error: null }))
			).resolves.toEqual([]);
		} finally {
			vi.useRealTimers();
		}
	});
});
