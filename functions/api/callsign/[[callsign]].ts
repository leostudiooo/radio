/**
 * CF Pages Function: Callsign Lookup API
 * Route: /api/callsign/:callsign
 *
 * Queries QRZ.com XML API for callsign data.
 * Environment variables needed: QRZ_USERNAME, QRZ_PASSWORD
 */

interface CallsignResponse {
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

interface QRZSession {
	key: string;
	expires: number;
}

let cachedSession: QRZSession | null = null;

// Leave transport headroom inside the client's eight-second deadline.
const QRZ_TIMEOUT_MS = 6500;

async function readQRZ(url: string, signal: AbortSignal) {
	signal.throwIfAborted();
	const response = await fetch(url, { signal });
	signal.throwIfAborted();
	if (response.status === 504 || response.status === 408)
		throw new DOMException('QRZ upstream timeout', 'TimeoutError');
	if (!response.ok) throw new Error(`QRZ HTTP ${response.status}`);
	const xml = await response.text();
	signal.throwIfAborted();
	return xml;
}

async function getQRZSession(
	username: string,
	password: string,
	signal: AbortSignal
): Promise<string> {
	const now = Date.now();

	if (cachedSession && cachedSession.expires > now) {
		return cachedSession.key;
	}

	const url = `https://xmldata.qrz.com/current/?username=${encodeURIComponent(username)};password=${encodeURIComponent(password)};agent=radio-ba4vun-1.0`;
	const text = await readQRZ(url, signal);

	const keyMatch = text.match(/<Key>([^<]+)<\/Key>/);
	if (!keyMatch?.[1].trim() || /<Error>/i.test(text)) {
		throw new Error('Failed to obtain QRZ session key');
	}

	cachedSession = {
		key: keyMatch[1],
		expires: now + 30 * 60 * 1000 // Cache for 30 minutes
	};

	return cachedSession.key;
}

function parseQRZResponse(xml: string, callsign: string): CallsignResponse {
	const result: CallsignResponse = { callsign };

	const extract = (tag: string): string | undefined => {
		const match = xml.match(new RegExp(`<${tag}>([^<]*)</${tag}>`));
		return match?.[1]?.trim() || undefined;
	};

	const name = extract('fname') || extract('name');
	if (name) result.name = name;

	const addr2 = extract('addr2');
	if (addr2) result.address = addr2;

	const grid = extract('grid');
	if (grid) result.grid_square = grid;

	const dxcc = extract('dxcc');
	if (dxcc) result.dxcc = parseInt(dxcc, 10);

	const country = extract('country');
	if (country) result.country = country;

	const cqz = extract('cqzone');
	if (cqz) result.cq_zone = parseInt(cqz, 10);

	const ituz = extract('ituzone');
	if (ituz) result.itu_zone = parseInt(ituz, 10);

	const lat = extract('lat');
	if (lat) result.lat = parseFloat(lat);

	const lon = extract('lon');
	if (lon) result.lon = parseFloat(lon);

	return result;
}

interface Credentials {
	QRZ_USERNAME: string;
	QRZ_PASSWORD: string;
}

async function lookup(callsign: string, env: Credentials, signal: AbortSignal) {
	for (let attempt = 0; attempt < 2; attempt++) {
		const key = await getQRZSession(env.QRZ_USERNAME, env.QRZ_PASSWORD, signal);
		const xml = await readQRZ(
			`https://xmldata.qrz.com/current/?s=${encodeURIComponent(key)};callsign=${encodeURIComponent(callsign)}`,
			signal
		);
		const error = xml.match(/<Error>([^<]*)<\/Error>/i)?.[1].trim();
		if (error && /^Session (Expired|Timeout|Invalid)\b/i.test(error)) {
			if (cachedSession?.key === key) cachedSession = null;
			continue;
		}
		if (error && /^(?:Callsign )?Not Found(?:\s*:|$)/i.test(error)) {
			return Response.json({ error: 'Callsign not found' }, { status: 404 });
		}
		const record = xml.match(/<Callsign>([\s\S]*?)<\/Callsign>/i)?.[1];
		if (/<Error>/i.test(xml) || !record || !/<call>\s*[^<\s]+\s*<\/call>/i.test(record))
			throw new Error('Invalid QRZ lookup response');
		return Response.json(parseQRZResponse(record, callsign), {
			headers: { 'Cache-Control': 'public, max-age=86400' }
		});
	}
	throw new Error('QRZ session renewal failed');
}

export async function onRequestGet({
	request,
	env
}: {
	request: Request;
	env: Credentials;
}): Promise<Response> {
	let callsign: string;
	try {
		callsign = decodeURIComponent(new URL(request.url).pathname.split('/').at(-1) ?? '')
			.trim()
			.toUpperCase();
	} catch {
		return Response.json({ error: 'Invalid callsign' }, { status: 400 });
	}
	if (callsign.length < 3 || callsign.length > 20)
		return Response.json({ error: 'Invalid callsign' }, { status: 400 });
	if (!env.QRZ_USERNAME || !env.QRZ_PASSWORD)
		return Response.json({ error: 'QRZ credentials not configured' }, { status: 500 });

	const controller = new AbortController();
	const cancel = () => controller.abort();
	const timeout = setTimeout(cancel, QRZ_TIMEOUT_MS);
	request.signal.addEventListener('abort', cancel, { once: true });
	try {
		if (request.signal.aborted) cancel();
		// Bound even a transport or body reader that ignores cancellation.
		const aborted = new Promise<never>((_, reject) => {
			controller.signal.throwIfAborted();
			controller.signal.addEventListener('abort', () => reject(controller.signal.reason), {
				once: true
			});
		});
		return await Promise.race([lookup(callsign, env, controller.signal), aborted]);
	} catch (cause) {
		if (request.signal.aborted)
			return Response.json({ error: 'Request cancelled' }, { status: 499 });
		if (controller.signal.aborted || (cause instanceof Error && cause.name === 'TimeoutError'))
			return Response.json({ error: 'QRZ lookup timed out' }, { status: 504 });
		return Response.json({ error: 'QRZ lookup failed' }, { status: 502 });
	} finally {
		clearTimeout(timeout);
		request.signal.removeEventListener('abort', cancel);
	}
}
