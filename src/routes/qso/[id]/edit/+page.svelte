<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/stores';
	import { supabase } from '$lib/supabase';
	import { localeStore } from '$lib/ui/stores/locale.svelte';
	import { toastStore } from '$lib/ui/stores/toast.svelte';
	import AdminGuard from '$lib/ui/components/AdminGuard.svelte';
	import { getQSOById, updateQSO, deleteQSO } from '$lib/logic/data/qso';
	import { runAuthenticated } from '$lib/logic/auth';
	import { buildQSOUpdate } from '$lib/logic/qso-form';
	import type { QSO, QSOInsert } from '$lib/logic/types/qso';
	import QSOForm from '$lib/ui/components/QSOForm.svelte';
	import LoadingSpinner from '$lib/ui/components/LoadingSpinner.svelte';
	import EmptyState from '$lib/ui/components/EmptyState.svelte';
	import Button from '$lib/ui/components/Button.svelte';

	const t = $derived(localeStore.translation);
	const id = $derived($page.params.id!);

	let qso: QSO | null = $state(null);
	let loading = $state(true);
	let notFound = $state(false);
	let loadError = $state(false);

	let loadSequence = 0;
	async function loadQSO() {
		const request = ++loadSequence;
		const recordId = id;
		loading = true;
		notFound = false;
		loadError = false;
		try {
			const result = await getQSOById(supabase, recordId);
			if (request !== loadSequence || recordId !== id) return;
			if (result) {
				qso = result;
			} else {
				notFound = true;
			}
		} catch {
			if (request === loadSequence) loadError = true;
		} finally {
			if (request === loadSequence) loading = false;
		}
	}

	$effect(() => {
		if (id) loadQSO();
	});

	async function handleSubmit(data: QSOInsert, signal?: AbortSignal) {
		try {
			if (!qso || qso.id !== id) throw new Error('Missing QSO');
			const recordId = qso.id;
			const update = buildQSOUpdate(qso, data);
			if (Object.keys(update).length)
				await runAuthenticated(
					supabase,
					'update QSO',
					(operationSignal) => updateQSO(supabase, recordId, update, operationSignal),
					undefined,
					signal
				);
			toastStore.success(t.qso.qsoSaved);
			void goto(resolve('/qso'));
		} catch (err) {
			toastStore.error(t.qso.saveFailed);
			throw err;
		}
	}

	async function handleDelete(signal: AbortSignal) {
		try {
			if (!qso || qso.id !== id) throw new Error('Missing QSO');
			const recordId = qso.id;
			await runAuthenticated(
				supabase,
				'delete QSO',
				(operationSignal) => deleteQSO(supabase, recordId, operationSignal),
				undefined,
				signal
			);
			toastStore.success(t.common.success);
			void goto(resolve('/qso'));
		} catch (error) {
			toastStore.error(t.qso.saveFailed);
			throw error;
		}
	}
</script>

<AdminGuard>
	{#if loading}
		<div class="flex justify-center py-[var(--space-12)]">
			<LoadingSpinner size="lg" />
		</div>
	{:else if notFound}
		<p class="text-[var(--color-text-muted)] text-[var(--text-body)]">QSO not found.</p>
	{:else if loadError}
		<EmptyState message={t.common.error}>
			{#snippet cta()}<Button variant="secondary" onclick={loadQSO}>{t.common.retry}</Button
				>{/snippet}
		</EmptyState>
	{:else if qso}
		<QSOForm
			formMode="edit"
			initialData={qso}
			profileId={qso.profile_id}
			onsubmit={handleSubmit}
			ondelete={handleDelete}
		/>
	{/if}
</AdminGuard>
