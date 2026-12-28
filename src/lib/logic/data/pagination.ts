import { DATABASE_READ_DEADLINE_MS, withDeadline } from '../deadline';
import { AppError, toAppError } from '../errors';

interface Page<T> {
	data: T[] | null;
	count: number | null;
	error: unknown;
}

// PostgREST may cap a range below the requested length. Advance by rows actually read.
// Callers must order by a unique key (or append one to their sort).
export function readAllPages<T extends { id: string }>(
	operation: string,
	read: (from: number, to: number, signal: AbortSignal) => PromiseLike<Page<T>>,
	externalSignal?: AbortSignal
): Promise<T[]> {
	return withDeadline(
		operation,
		120_000,
		async (signal) => {
			const rows: T[] = [];
			const ids = new Set<string>();
			let total: number | undefined;
			do {
				const { data, count, error } = await withDeadline(
					operation,
					DATABASE_READ_DEADLINE_MS,
					(pageSignal) => read(rows.length, rows.length + 499, pageSignal),
					signal
				);
				if (error) throw toAppError(error, operation);
				if (
					!data ||
					count == null ||
					(total !== undefined && count !== total) ||
					(!data.length && rows.length < count) ||
					rows.length + data.length > count
				) {
					throw new AppError(
						'conflict',
						operation,
						'Incomplete or changing result set. Retry the operation.',
						{ retryable: true }
					);
				}
				total = count;
				for (const row of data) {
					if (!row.id || ids.has(row.id))
						throw new AppError(
							'conflict',
							operation,
							'Unstable page boundary. Retry the operation.',
							{ retryable: true }
						);
					ids.add(row.id);
					rows.push(row);
				}
			} while (rows.length < total);
			return rows;
		},
		externalSignal
	);
}
