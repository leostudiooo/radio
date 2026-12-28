<script lang="ts">
	import { supabase } from '$lib/supabase';
	import { authStore } from '$lib/ui/stores/auth.svelte';
	import { localeStore } from '$lib/ui/stores/locale.svelte';
	import { settingsStore } from '$lib/ui/stores/settings.svelte';
	import { toastStore } from '$lib/ui/stores/toast.svelte';
	import { onDestroy } from 'svelte';
	import { parseADIFWithReport } from '$lib/logic/adif/parser';
	import { exportADIF } from '$lib/logic/adif';
	import { bulkCreateQSOs, getAllQSOs } from '$lib/logic/data/qso';
	import { runAuthenticated } from '$lib/logic/auth';
	import {
		DATABASE_WRITE_DEADLINE_MS,
		FILE_READ_DEADLINE_MS,
		withDeadline
	} from '$lib/logic/deadline';
	import { BANDS, MODES } from '$lib/logic/types/qso';
	import type { QSOInsert } from '$lib/logic/types/qso';
	import type { Column } from '$lib/ui/components/DataTable';
	import { buildQSOFilter } from '$lib/ui/utils/filters';

	import AdminGuard from '$lib/ui/components/AdminGuard.svelte';
	import PageHeader from '$lib/ui/components/PageHeader.svelte';
	import DataTable from '$lib/ui/components/DataTable.svelte';
	import FileUpload from '$lib/ui/components/FileUpload.svelte';
	import SegmentedToggle from '$lib/ui/components/SegmentedToggle.svelte';
	import Button from '$lib/ui/components/Button.svelte';
	import FormInput from '$lib/ui/components/FormInput.svelte';
	import FormSelect from '$lib/ui/components/FormSelect.svelte';
	import FormDate from '$lib/ui/components/FormDate.svelte';
	import CollapsibleSection from '$lib/ui/components/CollapsibleSection.svelte';
	import { SITE_CONFIG } from '$lib/config';

	const t = $derived(localeStore.translation);

	const bandOptions = $derived([
		{ value: '', label: t.qso.allBands },
		...BANDS.map((b) => ({ value: b, label: b }))
	]);
	const modeOptions = $derived([
		{ value: '', label: t.qso.allModes },
		...MODES.map((m) => ({ value: m, label: m }))
	]);

	type ImportStep = 'upload' | 'preview' | 'result';
	type ActiveTab = 'import' | 'export';

	let activeTab = $state<ActiveTab>('import');
	let importStep = $state<ImportStep>('upload');
	let report = $state.raw<ReturnType<typeof parseADIFWithReport>>({ records: [], errors: [] });
	const total = $derived(report.records.length + report.errors.length);
	const lifetime = new AbortController();
	onDestroy(() => {
		lifetime.abort();
		cancelImport();
	});

	let steps = $state<HTMLDivElement>();
	$effect(() => {
		const current = steps?.querySelector<HTMLElement>(`[data-step="${importStep}"]`);
		if (!steps || !current) return;
		const track = steps.getBoundingClientRect();
		const item = current.getBoundingClientRect();
		if (item.left < track.left) steps.scrollLeft += item.left - track.left;
		else if (item.right > track.right) steps.scrollLeft += item.right - track.right;
	});
	let importSuccess = $state(0);
	let interrupted = $state(false);
	let importErrors = $state(0);
	let importSkippedDuplicates = $state(0);
	let importPossibleDuplicates = $state(0);
	let importErrorDetails = $state<string[]>([]);
	let importDuplicateDetails = $state<string[]>([]);
	let importing = $state(false);
	let importProcessed = $state(0);
	let importController: AbortController | null = null;
	let parsingFile = $state(false);
	const MAX_ADIF_FILE_SIZE = 10 * 1024 * 1024;

	let filterCallsign = $state('');
	let filterBand = $state('');
	let filterMode = $state('');
	let filterDateFrom = $state('');
	let filterDateTo = $state('');
	let exporting = $state(false);

	const previewColumns: Column[] = $derived([
		{ key: 'recordNumber', header: '#' },
		{ key: 'callsign', header: t.qso.callsign },
		{
			key: 'qsoDate',
			valueKey: 'time_on',
			header: t.qso.date,
			format: (v: unknown) => {
				const iso = String(v ?? '');
				if (!iso) return '';
				if (!settingsStore.useLocalTime) return iso.slice(0, 10);
				const d = new Date(iso);
				return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
			}
		},
		{
			key: 'qsoTime',
			valueKey: 'time_on',
			header: t.qso.time,
			format: (v: unknown) => {
				const iso = String(v ?? '');
				if (!iso) return '';
				if (!settingsStore.useLocalTime) {
					const m = iso.match(/T(\d{2}:\d{2})/);
					return m ? m[1] : '';
				}
				const d = new Date(iso);
				return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
			}
		},
		{ key: 'band', header: t.qso.band },
		{ key: 'mode', header: t.qso.mode }
	]);

	function readFile(file: File): Promise<string> {
		return withDeadline(
			'read ADIF file',
			FILE_READ_DEADLINE_MS,
			(signal) =>
				new Promise((resolve, reject) => {
					const reader = new FileReader();
					const abort = () => reader.abort();
					signal.addEventListener('abort', abort, { once: true });
					reader.onload = () => resolve(String(reader.result ?? ''));
					reader.onerror = () => reject(reader.error ?? new Error('ADIF file read failed'));
					reader.onabort = () => reject(signal.reason ?? new Error('ADIF file read aborted'));
					reader.onloadend = () => signal.removeEventListener('abort', abort);
					reader.readAsText(file);
				}),
			lifetime.signal
		);
	}

	async function handleFile(file: File) {
		if (parsingFile) return;
		if (file.size > MAX_ADIF_FILE_SIZE) {
			toastStore.error(t.adif.fileTooLarge);
			return;
		}

		parsingFile = true;
		try {
			const content = await readFile(file);
			if (lifetime.signal.aborted) return;
			report = parseADIFWithReport(content);
			if (!total) {
				toastStore.error(t.adif.parseError);
				return;
			}

			importStep = 'preview';
		} catch {
			if (!lifetime.signal.aborted) toastStore.error(t.adif.readFailed);
		} finally {
			parsingFile = false;
		}
	}

	async function handleImport() {
		if (importing || !report.records.length) return;
		const profileId = authStore.user?.id;
		if (!profileId || !authStore.isAdmin) {
			toastStore.error(t.common.error);
			return;
		}
		// Supply the profile on each row so bulk results retain the original object identity.
		const rows = report.records.map(({ qso }) => ({ ...qso, profile_id: profileId }));
		const numbers = new Map<QSOInsert, number>(
			rows.map((row, i) => [row, report.records[i].recordNumber])
		);
		const identify = (qso: QSOInsert) => `#${numbers.get(qso) ?? '?'} ${qso.callsign}`;
		interrupted = false;
		importing = true;
		importProcessed = 0;
		importController = new AbortController();
		try {
			const result = await runAuthenticated(
				supabase,
				'import ADIF',
				(operationSignal) =>
					bulkCreateQSOs(supabase, rows, {
						signal: operationSignal,
						onProgress: (processed) => {
							if (!operationSignal.aborted) importProcessed = processed;
						}
					}),
				Math.min(
					30 * 60 * 1000,
					Math.max(DATABASE_WRITE_DEADLINE_MS, report.records.length * DATABASE_WRITE_DEADLINE_MS)
				),
				importController.signal
			);
			if (lifetime.signal.aborted) return;
			importSuccess = result.success.length;
			importErrors = report.errors.length + result.errors.length;
			importSkippedDuplicates = result.skippedDuplicates.length;
			importPossibleDuplicates = result.possibleDuplicates.length;
			importErrorDetails = result.errors.map(
				({ qso, kind, error }) => `${identify(qso)}: ${kind} — ${error}`
			);
			importDuplicateDetails = [
				...result.skippedDuplicates.map(
					({ qso }) => `${identify(qso)}: ${t.adif.exactDuplicateDetail}`
				),
				...result.possibleDuplicates.map(
					({ qso, matches }) =>
						`${identify(qso)}: ${t.adif.possibleDuplicateDetail.replace('{count}', String(matches.length))}`
				)
			];
			importStep = 'result';
			const summary = t.adif.importResult
				.replace('{success}', String(importSuccess))
				.replace('{duplicates}', String(importSkippedDuplicates))
				.replace('{possible}', String(importPossibleDuplicates))
				.replace('{errors}', String(importErrors));
			if (importErrors) toastStore.error(summary);
			else toastStore.success(summary);
		} catch (error) {
			interrupted = true;
			if (!lifetime.signal.aborted)
				toastStore.error(error instanceof Error ? error.message : t.common.error);
		} finally {
			importing = false;
			importController = null;
		}
	}

	function cancelImport() {
		importController?.abort();
	}

	function resetImport() {
		cancelImport();
		interrupted = false;
		importStep = 'upload';
		report = { records: [], errors: [] };
		importSuccess = 0;
		importErrors = 0;
		importSkippedDuplicates = 0;
		importPossibleDuplicates = 0;
		importErrorDetails = [];
		importDuplicateDetails = [];
		importProcessed = 0;
	}

	async function handleExport() {
		if (exporting) return;
		exporting = true;
		try {
			const qsos = await getAllQSOs(
				supabase,
				buildQSOFilter({
					callsign: filterCallsign,
					band: filterBand,
					mode: filterMode,
					dateFrom: filterDateFrom,
					dateTo: filterDateTo
				}),
				lifetime.signal
			);
			if (lifetime.signal.aborted) return;
			if (qsos.length === 0) {
				toastStore.info(t.adif.noQSOsToExport);
				return;
			}

			const adifContent = exportADIF(qsos);
			const now = new Date();
			const dateStr = [
				now.getFullYear(),
				String(now.getMonth() + 1).padStart(2, '0'),
				String(now.getDate()).padStart(2, '0')
			].join('');
			const filename = `${SITE_CONFIG.callsign}_qso_${dateStr}.adif`;

			const blob = new Blob([adifContent], { type: 'text/plain' });
			const url = URL.createObjectURL(blob);
			const a = document.createElement('a');
			a.href = url;
			a.download = filename;
			a.click();
			URL.revokeObjectURL(url);

			toastStore.success(t.adif.exported.replace('{count}', String(qsos.length)));
		} catch (error) {
			if (!lifetime.signal.aborted)
				toastStore.error(error instanceof Error ? error.message : t.common.error);
		} finally {
			exporting = false;
		}
	}
</script>

<svelte:head>
	<title>{t.adif.importTitle} / {t.adif.exportTitle}{SITE_CONFIG.pageTitleSuffix}</title>
</svelte:head>

<AdminGuard>
	<PageHeader title={t.adif.title} />

	<div class="mb-[var(--space-6)]">
		<SegmentedToggle
			options={[
				{ value: 'import', label: t.adif.importTitle },
				{ value: 'export', label: t.adif.exportTitle }
			]}
			value={activeTab}
			onchange={(v) => {
				activeTab = v as ActiveTab;
			}}
		/>
	</div>

	{#if activeTab === 'import'}
		<div
			bind:this={steps}
			class="mb-[var(--space-6)] flex min-w-0 gap-[var(--space-2)] overflow-x-auto whitespace-nowrap"
		>
			{#each [['upload', t.adif.importStep1], ['preview', t.adif.importStep2], ['result', t.adif.importStep3]] as [step, label], i (step)}
				<div
					data-step={step}
					aria-current={importStep === step ? 'step' : undefined}
					class="flex shrink-0 items-center gap-[var(--space-2)]"
				>
					<span
						class="inline-flex items-center justify-center px-2 font-medium text-[var(--text-body)]"
						style={importStep === step ? 'color: var(--color-text-on-accent)' : ''}
						class:bg-[var(--color-accent)]={importStep === step}
						class:bg-[var(--color-surface)]={importStep !== step}
						class:text-[var(--color-text-muted)]={importStep !== step}
						class:border={importStep !== step}
						class:border-[var(--color-border)]={importStep !== step}>{i + 1}</span
					>
					<span
						class="text-[var(--text-body)]"
						class:text-[var(--color-text-primary)]={importStep === step}
						class:text-[var(--color-text-muted)]={importStep !== step}>{label}</span
					>
				</div>
				{#if i < 2}
					<span class="mx-[var(--space-1)] shrink-0 self-center text-[var(--color-text-muted)]"
						>/</span
					>
				{/if}
			{/each}
		</div>

		{#if importStep !== 'upload'}
			<p class="mb-[var(--space-3)] text-[var(--color-text-secondary)]">
				{t.adif.foundInFile.replace('{count}', String(total))}
			</p>
			{#if report.errors.length}
				<details
					class="mb-[var(--space-3)] [overflow-wrap:anywhere] text-[var(--color-status-invalid)]"
				>
					<summary>{t.adif.parseError} ({report.errors.length})</summary>
					<ul>
						{#each report.errors as issue (issue.recordNumber)}
							<li>#{issue.recordNumber} {issue.message}</li>
						{/each}
					</ul>
				</details>
			{/if}
		{/if}
		{#if importStep === 'upload'}
			<div class="max-w-lg">
				<FileUpload accept=".adi,.adif" disabled={parsingFile} onfile={handleFile} />
			</div>
		{:else if importStep === 'preview'}
			<div class="flex flex-col gap-[var(--space-4)]">
				{#if report.records.length}
					<DataTable
						columns={previewColumns}
						data={report.records
							.slice(0, 10)
							.map(({ recordNumber, qso }) => ({ ...qso, recordNumber }))}
						keyExtractor={(row) => String(row.recordNumber)}
						emptyMessage=""
					/>

					{#if report.records.length > 10}
						<p class="text-[var(--color-text-muted)] text-[var(--text-aux)]">
							{t.adif.showingFirstOf
								.replace('{count}', '10')
								.replace('{total}', String(report.records.length))}
						</p>
					{/if}
				{/if}
				<div class="flex gap-[var(--space-3)]">
					{#if report.records.length}
						<Button variant="primary" onclick={handleImport} disabled={importing}>
							{importing ? t.common.loading : t.adif.importAll}
						</Button>
					{/if}
					<Button variant="secondary" onclick={importing ? cancelImport : resetImport}>
						{importing ? t.adif.cancelImport : t.common.cancel}
					</Button>
				</div>
				{#if importing || interrupted}
					<p class="text-[var(--color-text-secondary)] text-[var(--text-body)]">
						{t.adif.importProgress
							.replace('{processed}', String(importProcessed))
							.replace('{total}', String(report.records.length))}
					</p>
				{/if}
			</div>
		{:else if importStep === 'result'}
			<div class="flex flex-col gap-[var(--space-4)]">
				<p class="text-[var(--color-text-secondary)] text-[var(--text-body)]">
					{t.adif.importResult
						.replace('{success}', String(importSuccess))
						.replace('{duplicates}', String(importSkippedDuplicates))
						.replace('{possible}', String(importPossibleDuplicates))
						.replace('{errors}', String(importErrors))}
				</p>

				<div class="flex flex-wrap gap-[var(--space-4)] [overflow-wrap:anywhere]">
					<div
						class="card-panel flex flex-col gap-[var(--space-1)] px-[var(--space-4)] py-[var(--space-3)]"
					>
						<span class="font-semibold text-[var(--color-text-primary)] text-[var(--text-title)]"
							>{importSuccess}</span
						>
						<span
							class="tracking-wide text-[var(--color-text-muted)] text-[var(--text-aux)] uppercase"
							>{t.adif.importedLabel}</span
						>
					</div>
					{#if importErrorDetails.length > 0}
						<ul
							class="flex flex-col gap-[var(--space-1)] text-[var(--color-status-invalid)] text-[var(--text-body)]"
						>
							{#each importErrorDetails as detail, i (i)}
								<li>{detail}</li>
							{/each}
						</ul>
					{/if}
					{#if importSkippedDuplicates > 0}
						<div
							class="card-panel flex flex-col gap-[var(--space-1)] px-[var(--space-4)] py-[var(--space-3)]"
						>
							<span class="font-semibold text-[var(--color-text-primary)] text-[var(--text-title)]"
								>{importSkippedDuplicates}</span
							>
							<span
								class="tracking-wide text-[var(--color-text-muted)] text-[var(--text-aux)] uppercase"
								>{t.adif.duplicatesLabel}</span
							>
						</div>
					{/if}
					{#if importPossibleDuplicates > 0}
						<div
							class="card-panel flex flex-col gap-[var(--space-1)] px-[var(--space-4)] py-[var(--space-3)]"
						>
							<span class="font-semibold text-[var(--color-text-primary)] text-[var(--text-title)]"
								>{importPossibleDuplicates}</span
							>
							<span
								class="tracking-wide text-[var(--color-text-muted)] text-[var(--text-aux)] uppercase"
								>{t.adif.possibleDuplicatesLabel}</span
							>
						</div>
					{/if}
					{#if importErrors > 0}
						<div
							class="card-panel flex flex-col gap-[var(--space-1)] px-[var(--space-4)] py-[var(--space-3)]"
						>
							<span
								class="font-semibold text-[var(--color-status-invalid)] text-[var(--text-title)]"
								>{importErrors}</span
							>
							<span
								class="tracking-wide text-[var(--color-text-muted)] text-[var(--text-aux)] uppercase"
								>{t.adif.errorsLabel}</span
							>
						</div>
					{/if}
				</div>

				{#if importDuplicateDetails.length > 0}
					<ul
						class="flex flex-col gap-[var(--space-1)] text-[var(--color-text-secondary)] text-[var(--text-body)]"
					>
						{#each importDuplicateDetails as detail, i (i)}
							<li>{detail}</li>
						{/each}
					</ul>
				{/if}

				<Button variant="secondary" onclick={resetImport}>
					{t.adif.done}
				</Button>
			</div>
		{/if}
	{:else if activeTab === 'export'}
		<div class="flex max-w-2xl flex-col gap-[var(--space-6)]">
			<CollapsibleSection title={t.adif.filterDescription}>
				<div class="grid grid-cols-1 gap-[var(--space-3)] sm:grid-cols-2 lg:grid-cols-3">
					<FormInput
						label={t.qso.callsign}
						value={filterCallsign}
						placeholder={t.common.search}
						oninput={(v) => {
							filterCallsign = v;
						}}
					/>
					<FormSelect
						label={t.qso.band}
						value={filterBand}
						options={bandOptions}
						onchange={(v) => {
							filterBand = v;
						}}
					/>
					<FormSelect
						label={t.qso.mode}
						value={filterMode}
						options={modeOptions}
						onchange={(v) => {
							filterMode = v;
						}}
					/>
					<FormDate
						label={t.adif.dateFrom}
						value={filterDateFrom}
						onchange={(v) => {
							filterDateFrom = v;
						}}
					/>
					<FormDate
						label={t.adif.dateTo}
						value={filterDateTo}
						onchange={(v) => {
							filterDateTo = v;
						}}
					/>
				</div>
			</CollapsibleSection>

			<Button variant="primary" onclick={handleExport} disabled={exporting}>
				{exporting ? t.common.loading : t.adif.exportADIF}
			</Button>
		</div>
	{/if}
</AdminGuard>
