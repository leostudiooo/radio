import type { Session, User } from '@supabase/supabase-js';
import { supabase } from '$lib/supabase';
import { getProfile, getSession, onAuthStateChange } from '$lib/logic/auth';
import type { Profile } from '$lib/logic/types/auth';
import type { Subscription } from '@supabase/auth-js';
import { toAppError, type AppError } from '$lib/logic/errors';

let subscription: Subscription | null = null;
let listenerRegistered = false;

function createAuthStore() {
	let loading = $state(true);
	let session = $state<Session | null>(null);
	let user = $state<User | null>(null);
	let profile = $state<Profile | null>(null);
	let error = $state<AppError | null>(null);
	let profileRequestId = 0;

	const isAuthenticated = $derived(!!session && !!user);
	const callsign = $derived(profile?.callsign ?? null);
	const isAdmin = $derived(profile?.role === 'admin');

	async function refreshProfile() {
		const requestId = ++profileRequestId;
		const userId = user?.id;
		if (!userId) {
			loading = false;
			profile = null;
			error = null;
			return;
		}

		// A token refresh for the same account should not unmount protected forms.
		loading = !profile;
		try {
			const nextProfile = await getProfile(supabase, userId);
			if (requestId !== profileRequestId) return;
			if (nextProfile && nextProfile.id !== userId) throw new Error('Profile identity mismatch');
			profile = nextProfile;
			error = null;
		} catch (cause) {
			if (requestId !== profileRequestId) return;
			profile = null;
			error = toAppError(cause, 'load profile');
			throw error;
		} finally {
			if (requestId === profileRequestId) loading = false;
		}
	}

	function applySession(newSession: Session | null) {
		if (newSession?.user.id !== user?.id) {
			profile = null;
			error = null;
		}
		session = newSession;
		user = newSession?.user ?? null;
		// refreshProfile publishes failures to the guard via store.error.
		void refreshProfile().catch(() => undefined);
	}

	async function initAuth() {
		if (listenerRegistered) return;
		listenerRegistered = true;
		// A listener event supersedes the initial snapshot, including a late failure.
		const initialId = profileRequestId;
		try {
			subscription = onAuthStateChange(supabase, applySession);
			const nextSession = await getSession(supabase);
			if (initialId === profileRequestId) applySession(nextSession);
		} catch (cause) {
			if (initialId !== profileRequestId) return;
			error = toAppError(cause, 'initialize authentication');
			loading = false;
		}
	}

	function cleanup() {
		profileRequestId++;
		if (subscription) {
			subscription.unsubscribe();
			subscription = null;
			listenerRegistered = false;
		}
	}

	if (typeof window !== 'undefined') initAuth();
	if (import.meta.hot) import.meta.hot.dispose(cleanup);

	return {
		get loading() {
			return loading;
		},
		get session() {
			return session;
		},
		get user() {
			return user;
		},
		get profile() {
			return profile;
		},
		get error() {
			return error;
		},
		get isAuthenticated() {
			return isAuthenticated;
		},
		get callsign() {
			return callsign;
		},
		get isAdmin() {
			return isAdmin;
		},
		get refreshProfile() {
			return refreshProfile;
		}
	};
}

export const authStore = createAuthStore();
