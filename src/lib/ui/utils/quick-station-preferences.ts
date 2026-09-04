import { AppError } from '$lib/logic/errors';

const STORAGE_VERSION = 1;

export interface QuickStationPreferences {
	myRig: string;
	myAntenna: string;
}

interface QuickStationPreferencesEnvelope {
	version: number;
	savedAt: number;
	data: QuickStationPreferences;
}

export interface QuickStationPreferencesStore {
	load(): QuickStationPreferences | null;
	save(data: QuickStationPreferences): void;
}

function normalizePreferences(data: Partial<QuickStationPreferences>): QuickStationPreferences {
	return {
		myRig: String(data.myRig ?? '').trim(),
		myAntenna: String(data.myAntenna ?? '').trim()
	};
}

export function createQuickStationPreferencesStore(
	profileId: string,
	storage: Storage | null = typeof localStorage === 'undefined' ? null : localStorage
): QuickStationPreferencesStore {
	const key = `radio.quickStation.v1.${profileId}`;

	function requireStorage(): Storage {
		if (!storage)
			throw new AppError('unknown', 'access quick station preferences', 'Storage unavailable');
		return storage;
	}

	return {
		load() {
			const target = requireStorage();
			const raw = target.getItem(key);
			if (!raw) return null;

			try {
				const envelope = JSON.parse(raw) as QuickStationPreferencesEnvelope;
				if (envelope.version !== STORAGE_VERSION || !envelope.data) {
					target.removeItem(key);
					return null;
				}

				return normalizePreferences(envelope.data);
			} catch {
				target.removeItem(key);
				return null;
			}
		},
		save(data) {
			requireStorage().setItem(
				key,
				JSON.stringify({
					version: STORAGE_VERSION,
					savedAt: Date.now(),
					data: normalizePreferences(data)
				} satisfies QuickStationPreferencesEnvelope)
			);
		}
	};
}
