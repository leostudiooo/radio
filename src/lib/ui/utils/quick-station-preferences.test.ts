import { describe, expect, it } from 'vitest';
import { createQuickStationPreferencesStore } from './quick-station-preferences';

function memoryStorage(): Storage {
	const values = new Map<string, string>();
	return {
		get length() {
			return values.size;
		},
		clear: () => values.clear(),
		getItem: (key) => values.get(key) ?? null,
		key: (index) => [...values.keys()][index] ?? null,
		removeItem: (key) => values.delete(key),
		setItem: (key, value) => values.set(key, value)
	};
}

describe('QuickStationPreferencesStore', () => {
	it('saves and restores local station preferences per profile', () => {
		const storage = memoryStorage();
		const store = createQuickStationPreferencesStore('profile-1', storage);

		store.save({ myRig: ' IC7300 ', myAntenna: 'DP' });

		expect(store.load()).toEqual({ myRig: 'IC7300', myAntenna: 'DP' });
		expect(createQuickStationPreferencesStore('profile-2', storage).load()).toBeNull();
	});

	it('discards malformed preference data', () => {
		const storage = memoryStorage();
		storage.setItem('radio.quickStation.v1.profile-1', 'oops');

		expect(createQuickStationPreferencesStore('profile-1', storage).load()).toBeNull();
	});
});
