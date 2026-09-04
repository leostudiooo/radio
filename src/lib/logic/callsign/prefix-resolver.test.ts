import { describe, expect, it } from 'vitest';
import { resolveCallsignPrefix } from './prefix-resolver';

describe('resolveCallsignPrefix', () => {
	it('resolves ordinary Chinese callsigns from BIG CTY prefixes', () => {
		expect(resolveCallsignPrefix('by4wng')).toMatchObject({
			callsign: 'BY4WNG',
			entity: 'China',
			primaryPrefix: 'BY',
			continent: 'AS',
			cqZone: 24,
			ituZone: 44,
			matchKind: 'prefix'
		});
	});

	it('uses exact exception callsigns before generic prefixes', () => {
		expect(resolveCallsignPrefix('9M26MS')).toMatchObject({
			entity: 'East Malaysia',
			matchedPrefix: '9M26MS',
			matchKind: 'exact'
		});
	});

	it('falls back to the longest prefix for special event callsigns', () => {
		expect(resolveCallsignPrefix('HL100IARU')).toMatchObject({
			entity: 'Republic of Korea',
			primaryPrefix: 'HL',
			matchKind: 'prefix'
		});
		expect(resolveCallsignPrefix('8N60HAM')).toMatchObject({
			entity: 'Japan',
			primaryPrefix: 'JA',
			matchedPrefix: '8N',
			matchKind: 'prefix'
		});
	});

	it('allows curated exact exceptions without guessing digit-free prefixes', () => {
		expect(resolveCallsignPrefix('RAEM')).toMatchObject({
			entity: 'Asiatic Russia',
			matchedPrefix: 'RAEM',
			matchKind: 'exact'
		});
		expect(resolveCallsignPrefix('BYE')).toBeNull();
	});

	it('keeps portable suffixes resolvable without treating the suffix as the entity', () => {
		expect(resolveCallsignPrefix('VK2XYZ/P')).toMatchObject({
			entity: 'Australia',
			primaryPrefix: 'VK',
			matchKind: 'prefix'
		});
	});

	it('returns null for unsupported or unsafe callsign strings', () => {
		expect(resolveCallsignPrefix('')).toBeNull();
		expect(resolveCallsignPrefix('NO-DIGIT')).toBeNull();
		expect(resolveCallsignPrefix('THISISWAYTOOLONGFORARADIOCALL')).toBeNull();
	});
});
