import bigCtyData from './bigcty.dat?raw';

export type CallsignPrefixMatchKind = 'exact' | 'prefix';

export interface CallsignPrefixMatch {
	callsign: string;
	entity: string;
	primaryPrefix: string;
	matchedPrefix: string;
	matchKind: CallsignPrefixMatchKind;
	continent: string;
	cqZone?: number;
	ituZone?: number;
	latitude?: number;
	longitude?: number;
	timeOffset?: number;
	source: 'big-cty';
}

interface CtyEntity {
	entity: string;
	primaryPrefix: string;
	continent: string;
	cqZone?: number;
	ituZone?: number;
	latitude?: number;
	longitude?: number;
	timeOffset?: number;
}

interface CtyEntry extends CtyEntity {
	pattern: string;
	matchKind: CallsignPrefixMatchKind;
}

interface CtyDatabase {
	exact: Map<string, CtyEntry>;
	prefixes: CtyEntry[];
}

let cachedDatabase: CtyDatabase | undefined;

function normalizeCallsign(value: string): string | null {
	const normalized = value.trim().toUpperCase();

	if (normalized.length < 3 || normalized.length > 20) return null;
	if (!/^[A-Z0-9/]+$/.test(normalized)) return null;

	return normalized;
}

function cleanPattern(value: string): string | null {
	const normalized = value.trim().replace(/^\*/, '').toUpperCase();

	if (!normalized || !/^[A-Z0-9/]+$/.test(normalized)) return null;

	return normalized;
}

function numberValue(value: string): number | undefined {
	const parsed = Number(value.trim());

	return Number.isFinite(parsed) ? parsed : undefined;
}

function parseHeader(line: string): CtyEntity | null {
	const match = line.match(
		/^(.+?):\s*(\d+):\s*(\d+):\s*([A-Z]{2}):\s*(-?\d+(?:\.\d+)?):\s*(-?\d+(?:\.\d+)?):\s*(-?\d+(?:\.\d+)?):\s*([^:]+):\s*$/
	);
	if (!match) return null;

	const primaryPrefix = cleanPattern(match[8]);
	if (!primaryPrefix) return null;

	return {
		entity: match[1].trim(),
		cqZone: numberValue(match[2]),
		ituZone: numberValue(match[3]),
		continent: match[4],
		latitude: numberValue(match[5]),
		longitude: numberValue(match[6]),
		timeOffset: numberValue(match[7]),
		primaryPrefix
	};
}

function parseToken(rawToken: string, entity: CtyEntity): CtyEntry | null {
	let token = rawToken.trim().replace(/;$/, '');
	if (!token) return null;

	const matchKind: CallsignPrefixMatchKind = token.startsWith('=') ? 'exact' : 'prefix';
	if (matchKind === 'exact') token = token.slice(1);

	let cqZone = entity.cqZone;
	let ituZone = entity.ituZone;

	for (;;) {
		const cqMatch = token.match(/\((\d+)\)$/);
		if (cqMatch) {
			cqZone = numberValue(cqMatch[1]);
			token = token.slice(0, -cqMatch[0].length);
			continue;
		}

		const ituMatch = token.match(/\[(\d+)\]$/);
		if (ituMatch) {
			ituZone = numberValue(ituMatch[1]);
			token = token.slice(0, -ituMatch[0].length);
			continue;
		}

		break;
	}

	const pattern = cleanPattern(token);
	if (!pattern) return null;

	return {
		...entity,
		cqZone,
		ituZone,
		pattern,
		matchKind
	};
}

function parseCtyData(data: string): CtyDatabase {
	const exact = new Map<string, CtyEntry>();
	const prefixes: CtyEntry[] = [];
	let entity: CtyEntity | null = null;

	for (const line of data.split(/\r?\n/)) {
		if (!line.trim()) continue;

		if (!line.startsWith(' ')) {
			entity = parseHeader(line);
			continue;
		}

		if (!entity) continue;

		for (const token of line.trim().split(',')) {
			const entry = parseToken(token, entity);
			if (!entry) continue;

			if (entry.matchKind === 'exact') {
				exact.set(entry.pattern, entry);
			} else {
				prefixes.push(entry);
			}
		}
	}

	prefixes.sort((a, b) => b.pattern.length - a.pattern.length);

	return { exact, prefixes };
}

function getDatabase(): CtyDatabase {
	cachedDatabase ??= parseCtyData(bigCtyData);

	return cachedDatabase;
}

function entryToMatch(callsign: string, entry: CtyEntry): CallsignPrefixMatch {
	return {
		callsign,
		entity: entry.entity,
		primaryPrefix: entry.primaryPrefix,
		matchedPrefix: entry.pattern,
		matchKind: entry.matchKind,
		continent: entry.continent,
		cqZone: entry.cqZone,
		ituZone: entry.ituZone,
		latitude: entry.latitude,
		longitude: entry.longitude,
		timeOffset: entry.timeOffset,
		source: 'big-cty'
	};
}

export function resolveCallsignPrefix(callsign: string): CallsignPrefixMatch | null {
	const normalized = normalizeCallsign(callsign);
	if (!normalized) return null;

	const database = getDatabase();
	const exact = database.exact.get(normalized);
	if (exact) return entryToMatch(normalized, exact);
	if (!/\d/.test(normalized)) return null;

	const prefix = database.prefixes.find((entry) => normalized.startsWith(entry.pattern));

	return prefix ? entryToMatch(normalized, prefix) : null;
}

export function resetCallsignPrefixCacheForTests() {
	cachedDatabase = undefined;
}
