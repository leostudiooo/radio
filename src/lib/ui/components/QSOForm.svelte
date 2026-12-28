<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { localeStore } from '$lib/ui/stores/locale.svelte';
	import { settingsStore } from '$lib/ui/stores/settings.svelte';
	import { BANDS, MODES, CONTINENTS, ADIF_QSL_STATUS } from '$lib/logic/types/qso';
	import { defaultRSTForMode, validateQSO } from '$lib/logic/validation';
	import { bandFromFrequency, canReplaceWithLookup } from '$lib/logic/utils';
	import {
		resolveCallsignPrefix,
		type CallsignPrefixMatch
	} from '$lib/logic/callsign/prefix-resolver';
	import type { QSO, QSOInsert, ValidationResult } from '$lib/logic/types/qso';
	import type { QSOCallsignHistory, QSOCallsignHistoryRow } from '$lib/logic/data/qso';

	import PageHeader from '$lib/ui/components/PageHeader.svelte';
	import FormInput from '$lib/ui/components/FormInput.svelte';
	import FormSelect from '$lib/ui/components/FormSelect.svelte';
	import FormDate from '$lib/ui/components/FormDate.svelte';
	import FormTime from '$lib/ui/components/FormTime.svelte';
	import FormTextarea from '$lib/ui/components/FormTextarea.svelte';
	import FormToggle from '$lib/ui/components/FormToggle.svelte';
	import CollapsibleSection from '$lib/ui/components/CollapsibleSection.svelte';
	import ValidationErrors from '$lib/ui/components/ValidationErrors.svelte';
	import ConfirmDialog from '$lib/ui/components/ConfirmDialog.svelte';
	import Button from '$lib/ui/components/Button.svelte';
	import LoadingSpinner from '$lib/ui/components/LoadingSpinner.svelte';
	import SegmentedToggle from '$lib/ui/components/SegmentedToggle.svelte';
	import { SITE_CONFIG } from '$lib/config';
	import type { Equipment } from '$lib/logic/types/equipment';
	import { toAppError } from '$lib/logic/errors';
	import { createDraftStore } from '$lib/ui/utils/draft';
	import { formatDate, formatTime } from '$lib/ui/utils/format';
	import { createQuickStationPreferencesStore } from '$lib/ui/utils/quick-station-preferences';
	import {
		QUICK_RST_VALUES,
		activeAntennaOptions as getActiveAntennaOptions,
		activeEquipmentDefaults,
		activeRigOptions as getActiveRigOptions,
		applyQuickModeDefaults,
		initialQuickDefaults,
		modeForFrequency,
		powerOptions as getPowerOptions,
		recentFrequencyOptions as getRecentFrequencyOptions,
		type LogMode,
		type QuickFrequencyOption
	} from '$lib/ui/utils/quick-qso';

	interface Props {
		formMode: 'create' | 'edit';
		initialData?: QSO;
		profileId: string;
		profileQth?: string;
		recentQSOs?: QSO[];
		activeEquipment?: Equipment[];
		loadCallsignHistory?: (callsign: string, signal?: AbortSignal) => Promise<QSOCallsignHistory>;
		onsubmit: (data: QSOInsert, signal?: AbortSignal) => Promise<void>;
		ondelete?: () => Promise<void>;
	}

	let {
		formMode,
		initialData,
		profileId,
		profileQth = '',
		recentQSOs = [],
		activeEquipment = [],
		loadCallsignHistory,
		onsubmit,
		ondelete
	}: Props = $props();

	const BAND_FREQ: Record<string, number> = {
		'160m': 1.85,
		'80m': 3.75,
		'60m': 5.357,
		'40m': 7.15,
		'30m': 10.125,
		'20m': 14.175,
		'17m': 18.118,
		'15m': 21.225,
		'12m': 24.94,
		'10m': 28.5,
		'6m': 50.15,
		'4m': 70.15,
		'2m': 145.5,
		'70cm': 435,
		'23cm': 1295
	};

	function utcNow(): string {
		return new Date().toISOString().slice(0, 19) + 'Z';
	}

	function initialTimeOn(): string {
		return formMode === 'create' ? utcNow() : '';
	}

	function initialLogMode(): LogMode {
		return initialQuickDefaults(formMode).logMode;
	}

	function initialBand(): string {
		return initialQuickDefaults(formMode).band;
	}

	function initialMode(): string {
		return initialQuickDefaults(formMode).mode;
	}

	function initialRST(): string {
		return initialQuickDefaults(formMode).rstSent;
	}

	function initialPower(): string {
		return initialQuickDefaults(formMode).power;
	}

	function replaceLocalDate(value: string, newDate: string): string {
		const current = new Date(value);
		const [year, month, day] = newDate.split('-').map(Number);
		const updated = new Date(
			year,
			month - 1,
			day,
			current.getHours(),
			current.getMinutes(),
			current.getSeconds()
		);
		return updated.toISOString().slice(0, 19) + 'Z';
	}

	function replaceLocalTime(value: string, newTime: string): string {
		const current = new Date(value);
		const [hours, minutes] = newTime.split(':').map(Number);
		const updated = new Date(
			current.getFullYear(),
			current.getMonth(),
			current.getDate(),
			hours,
			minutes,
			0
		);
		return updated.toISOString().slice(0, 19) + 'Z';
	}

	const bandOptions = BANDS.map((b) => ({ value: b, label: b }));
	const modeOptions = MODES.map((m) => ({ value: m, label: m }));
	const contOptions = CONTINENTS.map((c) => ({ value: c, label: c }));
	const qslStatusOptions = ADIF_QSL_STATUS.map((s) => ({ value: s, label: s }));
	const t = $derived(localeStore.translation);

	const qslViaOptions = $derived([
		{ value: '', label: '\u2014' },
		{ value: 'B', label: t.qso.qslViaBureau },
		{ value: 'D', label: t.qso.qslViaDirect },
		{ value: 'E', label: t.qso.qslViaElectronic },
		{ value: 'M', label: t.qso.qslViaManager }
	]);

	const logModeOptions = $derived([
		{ value: 'quick', label: t.qso.quickLog },
		{ value: 'standard', label: t.qso.standardLog }
	]);

	const radioQSOs = $derived(recentQSOs.filter((qso) => !qso.is_eyeball));
	const recentFrequencyOptions = $derived(getRecentFrequencyOptions(radioQSOs));
	const powerOptions = $derived(getPowerOptions(recentQSOs));

	const activeRigOptions = $derived(getActiveRigOptions(activeEquipment));

	const activeAntennaOptions = $derived(getActiveAntennaOptions(activeEquipment));

	let logMode = $state<LogMode>(initialLogMode());
	let callsign = $state('');
	let timeOn = $state(initialTimeOn());
	let band = $state(initialBand());
	let freq = $state('');
	let qsoMode = $state(initialMode());
	let rstSent = $state(initialRST());
	let rstRcvd = $state(initialRST());
	let isEyeball = $state(false);

	let datePart = $derived.by(() => {
		if (!settingsStore.useLocalTime) return timeOn.slice(0, 10);
		const d = new Date(timeOn);
		return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
	});
	let timePart = $derived.by(() => {
		if (!settingsStore.useLocalTime) return timeOn.slice(11, 16);
		const d = new Date(timeOn);
		return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
	});

	function handleDateChange(newDate: string) {
		if (!settingsStore.useLocalTime) {
			timeOn = `${newDate}T${timePart}:00Z`;
		} else {
			timeOn = replaceLocalDate(timeOn, newDate);
		}
		saved = false;
	}

	function handleTimeChange(newTime: string) {
		if (!settingsStore.useLocalTime) {
			timeOn = `${datePart}T${newTime}:00Z`;
		} else {
			timeOn = replaceLocalTime(timeOn, newTime);
		}
		saved = false;
	}

	let optName = $state('');
	let optQth = $state('');
	let optGrid = $state('');
	let optPower = $state(initialPower());
	let optComment = $state('');
	let optPropMode = $state('');
	let quickMyRig = $state('');
	let quickMyAntenna = $state('');

	let timeOff = $state('');

	let optSubmode = $state('');
	let optSatName = $state('');
	let optOperator = $state('');

	let optLatitude = $state('');
	let optLongitude = $state('');
	let optAntAz = $state('');
	let optAntEl = $state('');
	let optDistance = $state('');

	let optDxcc = $state('');
	let optCountry = $state('');
	let optCqZone = $state('');
	let optItuZone = $state('');
	let optCont = $state('');

	let optQslSent = $state('');
	let optQslSentVia = $state('');
	let optQslRcvd = $state('');
	let optQslRcvdVia = $state('');
	let optLotwQslSent = $state('');
	let optLotwQslRcvd = $state('');
	let optEqslQslSent = $state('');
	let optEqslQslRcvd = $state('');

	let errors = $state<ValidationResult['errors']>([]);
	let submitting = $state(false);
	let saved = $state(false);
	let showDeleteConfirm = $state(false);
	let quickEquipmentDefaultsApplied = $state(false);
	let quickStationPreferencesAvailable = $state(true);
	let submitError = $state('');
	let draftReady = $state(false);
	let draftRestored = $state(false);
	let draftAvailable = $state(true);
	let formEpoch = $state(0);
	let validationRef: HTMLDivElement | undefined = $state();
	let draftSaveTimer: ReturnType<typeof setTimeout> | null = null;
	let submitController: AbortController | null = null;
	let submitRequestId = 0;

	interface QSOFormDraft {
		logMode: LogMode;
		callsign: string;
		timeOn: string;
		timeOff: string;
		band: string;
		freq: string;
		qsoMode: string;
		rstSent: string;
		rstRcvd: string;
		isEyeball: boolean;
		optName: string;
		optQth: string;
		optGrid: string;
		optPower: string;
		optComment: string;
		optPropMode: string;
		quickMyRig: string;
		quickMyAntenna: string;
		optSubmode: string;
		optSatName: string;
		optOperator: string;
		optLatitude: string;
		optLongitude: string;
		optAntAz: string;
		optAntEl: string;
		optDistance: string;
		optDxcc: string;
		optCountry: string;
		optCqZone: string;
		optItuZone: string;
		optCont: string;
		optQslSent: string;
		optQslSentVia: string;
		optQslRcvd: string;
		optQslRcvdVia: string;
		optLotwQslSent: string;
		optLotwQslRcvd: string;
		optEqslQslSent: string;
		optEqslQslRcvd: string;
	}

	function getDraftStore() {
		const key = `radio.draft.qso.v1.${profileId}.${formMode}.${initialData?.id ?? 'new'}`;
		return createDraftStore<QSOFormDraft>(key);
	}

	function getQuickStationPreferencesStore() {
		return createQuickStationPreferencesStore(profileId);
	}

	function applyQuickStationPreferences() {
		if (formMode !== 'create' || logMode !== 'quick') return;

		try {
			const preferences = getQuickStationPreferencesStore().load();
			if (!preferences) return;

			quickMyRig ||= preferences.myRig;
			quickMyAntenna ||= preferences.myAntenna;
		} catch {
			quickStationPreferencesAvailable = false;
		}
	}

	function collectDraft(): QSOFormDraft {
		return {
			logMode,
			callsign,
			timeOn,
			timeOff,
			band,
			freq,
			qsoMode,
			rstSent,
			rstRcvd,
			isEyeball,
			optName,
			optQth,
			optGrid,
			optPower,
			optComment,
			optPropMode,
			quickMyRig,
			quickMyAntenna,
			optSubmode,
			optSatName,
			optOperator,
			optLatitude,
			optLongitude,
			optAntAz,
			optAntEl,
			optDistance,
			optDxcc,
			optCountry,
			optCqZone,
			optItuZone,
			optCont,
			optQslSent,
			optQslSentVia,
			optQslRcvd,
			optQslRcvdVia,
			optLotwQslSent,
			optLotwQslRcvd,
			optEqslQslSent,
			optEqslQslRcvd
		};
	}

	function applyDraft(draft: QSOFormDraft) {
		logMode = draft.logMode;
		callsign = draft.callsign;
		timeOn = draft.timeOn;
		timeOff = draft.timeOff;
		band = draft.band;
		freq = draft.freq;
		qsoMode = draft.qsoMode;
		rstSent = draft.rstSent;
		rstRcvd = draft.rstRcvd;
		isEyeball = draft.isEyeball;
		optName = draft.optName;
		optQth = draft.optQth;
		optGrid = draft.optGrid;
		optPower = draft.optPower;
		optComment = draft.optComment;
		optPropMode = draft.optPropMode;
		quickMyRig = draft.quickMyRig;
		quickMyAntenna = draft.quickMyAntenna;
		optSubmode = draft.optSubmode;
		optSatName = draft.optSatName;
		optOperator = draft.optOperator;
		optLatitude = draft.optLatitude;
		optLongitude = draft.optLongitude;
		optAntAz = draft.optAntAz;
		optAntEl = draft.optAntEl;
		optDistance = draft.optDistance;
		optDxcc = draft.optDxcc;
		optCountry = draft.optCountry;
		optCqZone = draft.optCqZone;
		optItuZone = draft.optItuZone;
		optCont = draft.optCont;
		optQslSent = draft.optQslSent;
		optQslSentVia = draft.optQslSentVia;
		optQslRcvd = draft.optQslRcvd;
		optQslRcvdVia = draft.optQslRcvdVia;
		optLotwQslSent = draft.optLotwQslSent;
		optLotwQslRcvd = draft.optLotwQslRcvd;
		optEqslQslSent = draft.optEqslQslSent;
		optEqslQslRcvd = draft.optEqslQslRcvd;
	}

	function saveDraftNow() {
		if (!draftReady || saved) return;
		try {
			getDraftStore().save(collectDraft());
		} catch {
			draftAvailable = false;
		}
	}

	function clearDraft() {
		if (draftSaveTimer) clearTimeout(draftSaveTimer);
		try {
			getDraftStore().clear();
		} catch {
			draftAvailable = false;
		}
	}

	$effect(() => {
		if (!draftReady || formMode !== 'create' || logMode !== 'quick') return;

		try {
			getQuickStationPreferencesStore().save({ myRig: quickMyRig, myAntenna: quickMyAntenna });
		} catch {
			quickStationPreferencesAvailable = false;
		}
	});

	$effect(() => {
		const draft = collectDraft();
		if (!draftReady || saved) return;
		if (draftSaveTimer) clearTimeout(draftSaveTimer);
		draftSaveTimer = setTimeout(() => {
			try {
				getDraftStore().save(draft);
			} catch {
				draftAvailable = false;
			}
		}, 300);
	});

	function restoreDraft(rebuild: boolean) {
		try {
			const draft = getDraftStore().load();
			if (draft) {
				applyDraft(draft);
				draftRestored = true;
			}
			if (rebuild) formEpoch += 1;
		} catch {
			draftAvailable = false;
		}
	}

	function resumeForm() {
		if (submitting) {
			submitRequestId += 1;
			submitController?.abort();
			submitController = null;
			submitting = false;
			submitError = t.qso.saveFailed;
		}
		restoreDraft(true);
	}

	onMount(() => {
		restoreDraft(false);
		applyQuickStationPreferences();
		draftReady = true;
		let wasHidden = document.visibilityState === 'hidden';

		const handlePageShow = (event: PageTransitionEvent) => {
			if (event.persisted) resumeForm();
		};
		const handleVisibilityChange = () => {
			if (document.visibilityState === 'hidden') {
				wasHidden = true;
				saveDraftNow();
			} else if (wasHidden) {
				wasHidden = false;
				resumeForm();
			}
		};
		const handlePageHide = () => saveDraftNow();

		window.addEventListener('pageshow', handlePageShow);
		window.addEventListener('pagehide', handlePageHide);
		document.addEventListener('visibilitychange', handleVisibilityChange);

		return () => {
			window.removeEventListener('pageshow', handlePageShow);
			window.removeEventListener('pagehide', handlePageHide);
			document.removeEventListener('visibilitychange', handleVisibilityChange);
		};
	});

	let datePartOff = $derived.by(() => {
		if (!timeOff) return '';
		if (!settingsStore.useLocalTime) return timeOff.slice(0, 10);
		const d = new Date(timeOff);
		return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
	});
	let timePartOff = $derived.by(() => {
		if (!timeOff) return '';
		if (!settingsStore.useLocalTime) return timeOff.slice(11, 16);
		const d = new Date(timeOff);
		return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
	});

	function handleDateOffChange(newDate: string) {
		if (!timeOff) {
			timeOff = `${newDate}T00:00:00Z`;
		} else if (!settingsStore.useLocalTime) {
			timeOff = `${newDate}T${timePartOff}:00Z`;
		} else {
			timeOff = replaceLocalDate(timeOff, newDate);
		}
		saved = false;
	}

	function handleTimeOffChange(newTime: string) {
		if (!timeOff) {
			const today = new Date().toISOString().slice(0, 10);
			timeOff = `${today}T${newTime}:00Z`;
		} else if (!settingsStore.useLocalTime) {
			timeOff = `${datePartOff}T${newTime}:00Z`;
		} else {
			timeOff = replaceLocalTime(timeOff, newTime);
		}
		saved = false;
	}

	let callsignContextTimer: ReturnType<typeof setTimeout> | null = null;
	let callsignContextController: AbortController | null = null;
	let lookingUp = $state(false);
	let callsignContextRequestId = 0;
	let callsignHistory = $state<QSOCallsignHistory | null>(null);
	let callsignPrefixMatch = $state<CallsignPrefixMatch | null>(null);
	let callsignHistoryUnavailable = $state(false);
	let automaticMode: string | undefined = initialMode();
	let autofillName: string | undefined;
	let autofillQth: string | undefined;
	let autofillGrid: string | undefined;
	let autofillCountry: string | undefined;
	let autofillDxcc: string | undefined;
	let autofillCqZone: string | undefined;
	let autofillItuZone: string | undefined;
	let autofillCont: string | undefined;

	function applyModeDefault(value: string | undefined, force = false) {
		if (!value) return;
		if (!force && !canReplaceWithLookup(qsoMode, undefined, automaticMode)) return;

		const prevMode = qsoMode;
		qsoMode = value;
		automaticMode = value;
		if (prevMode === '' || rstSent === defaultRSTForMode(prevMode)) {
			rstSent = defaultRSTForMode(value);
		}
		if (prevMode === '' || rstRcvd === defaultRSTForMode(prevMode)) {
			rstRcvd = defaultRSTForMode(value);
		}
	}

	function applyPrefixAutofill(info: CallsignPrefixMatch) {
		if (info.entity && canReplaceWithLookup(optCountry, initialData?.country, autofillCountry)) {
			optCountry = info.entity;
			autofillCountry = info.entity;
		}
		if (
			info.cqZone &&
			canReplaceWithLookup(optCqZone, initialData?.cq_zone?.toString(), autofillCqZone)
		) {
			optCqZone = String(info.cqZone);
			autofillCqZone = optCqZone;
		}
		if (
			info.ituZone &&
			canReplaceWithLookup(optItuZone, initialData?.itu_zone?.toString(), autofillItuZone)
		) {
			optItuZone = String(info.ituZone);
			autofillItuZone = optItuZone;
		}
		if (info.continent && canReplaceWithLookup(optCont, initialData?.cont, autofillCont)) {
			optCont = info.continent;
			autofillCont = info.continent;
		}
	}

	function applyHistoryAutofill(info: QSOCallsignHistoryRow) {
		if (info.name && canReplaceWithLookup(optName, initialData?.name, autofillName)) {
			optName = info.name;
			autofillName = info.name;
		}
		if (info.qth && canReplaceWithLookup(optQth, initialData?.qth, autofillQth)) {
			optQth = info.qth;
			autofillQth = info.qth;
		}
		if (info.grid_square && canReplaceWithLookup(optGrid, initialData?.grid_square, autofillGrid)) {
			optGrid = info.grid_square;
			autofillGrid = info.grid_square;
		}
		if (info.country && canReplaceWithLookup(optCountry, initialData?.country, autofillCountry)) {
			optCountry = info.country;
			autofillCountry = info.country;
		}
		if (info.dxcc && canReplaceWithLookup(optDxcc, initialData?.dxcc?.toString(), autofillDxcc)) {
			optDxcc = String(info.dxcc);
			autofillDxcc = optDxcc;
		}
		if (
			info.cq_zone &&
			canReplaceWithLookup(optCqZone, initialData?.cq_zone?.toString(), autofillCqZone)
		) {
			optCqZone = String(info.cq_zone);
			autofillCqZone = optCqZone;
		}
		if (
			info.itu_zone &&
			canReplaceWithLookup(optItuZone, initialData?.itu_zone?.toString(), autofillItuZone)
		) {
			optItuZone = String(info.itu_zone);
			autofillItuZone = optItuZone;
		}
		if (info.cont && canReplaceWithLookup(optCont, initialData?.cont, autofillCont)) {
			optCont = info.cont;
			autofillCont = info.cont;
		}
	}

	function latestQSODescription(info: QSOCallsignHistoryRow): string {
		const date = formatDate(info.time_on, { useLocalTime: settingsStore.useLocalTime });
		const time = formatTime(info.time_on, { useLocalTime: settingsStore.useLocalTime });
		const qsoParts = [
			info.band,
			info.mode,
			info.freq != null ? `${info.freq} ${t.common.unit.mhz}` : ''
		].filter(Boolean);

		return [date, time, qsoParts.join(' ')].filter(Boolean).join(' \u00b7 ');
	}

	function prefixDescription(info: CallsignPrefixMatch): string {
		const zones = [
			info.cqZone ? `CQ ${info.cqZone}` : '',
			info.ituZone ? `ITU ${info.ituZone}` : ''
		].filter(Boolean);
		const prefix =
			info.matchKind === 'exact'
				? info.matchedPrefix
				: `${info.matchedPrefix} -> ${info.primaryPrefix}`;

		return t.qso.callsignPrefixKnown
			.replace('{entity}', info.entity)
			.replace('{prefix}', prefix)
			.replace('{zones}', zones.join(' / ') || t.qso.zoneUnknown);
	}

	let callsignContextLines = $derived.by(() => {
		const lines: string[] = [];

		if (callsignHistory) {
			if (callsignHistory.total > 0 && callsignHistory.latest) {
				lines.push(
					t.qso.callsignHistoryKnown
						.replace('{count}', String(callsignHistory.total))
						.replace('{latest}', latestQSODescription(callsignHistory.latest))
				);
			} else {
				lines.push(t.qso.callsignHistoryFirst);
			}
		}

		if (callsignPrefixMatch) lines.push(prefixDescription(callsignPrefixMatch));

		return lines;
	});

	function handleCallsignInput(value: string) {
		callsign = value;
		saved = false;
		callsignHistory = null;
		callsignHistoryUnavailable = false;
		if (callsignContextTimer) clearTimeout(callsignContextTimer);
		callsignContextController?.abort();
		callsignContextController = null;
		const requestId = ++callsignContextRequestId;
		const normalized = value.trim().toUpperCase();
		callsignPrefixMatch = resolveCallsignPrefix(normalized);
		if (callsignPrefixMatch) applyPrefixAutofill(callsignPrefixMatch);

		if (normalized.length >= 3 && loadCallsignHistory) {
			lookingUp = true;
			callsignContextTimer = setTimeout(async () => {
				const controller = new AbortController();
				callsignContextController = controller;
				try {
					const history = await loadCallsignHistory(normalized, controller.signal);
					if (requestId !== callsignContextRequestId) return;
					callsignHistory = history;
					if (history.latest) applyHistoryAutofill(history.latest);
				} catch {
					if (requestId !== callsignContextRequestId) return;
					callsignHistoryUnavailable = true;
				} finally {
					if (requestId === callsignContextRequestId) {
						lookingUp = false;
						callsignContextController = null;
					}
				}
			}, 500);
		} else {
			lookingUp = false;
		}
	}

	onDestroy(() => {
		submitRequestId += 1;
		submitController?.abort();
		saveDraftNow();
		if (draftSaveTimer) clearTimeout(draftSaveTimer);
		if (callsignContextTimer) clearTimeout(callsignContextTimer);
		callsignContextController?.abort();
		callsignContextRequestId += 1;
	});

	function handleBandChange(value: string) {
		band = value;
		saved = false;
		if (formMode === 'create' && value && BAND_FREQ[value]) {
			freq = String(BAND_FREQ[value]);
			applyModeDefault(modeForFrequency(radioQSOs, freq));
		}
	}

	function handleFreqInput(value: string) {
		freq = value;
		saved = false;
		if (isEyeball) return;
		const detected = bandFromFrequency(value);
		if (detected) band = detected;
		applyModeDefault(modeForFrequency(radioQSOs, value));
	}

	function handleModeChange(value: string) {
		if (formMode === 'create') {
			const prevMode = qsoMode;
			qsoMode = value;
			automaticMode = undefined;
			saved = false;
			if (prevMode === '' || rstSent === defaultRSTForMode(prevMode)) {
				rstSent = defaultRSTForMode(value);
			}
			if (prevMode === '' || rstRcvd === defaultRSTForMode(prevMode)) {
				rstRcvd = defaultRSTForMode(value);
			}
		} else {
			qsoMode = value;
		}
	}

	function handleLogModeChange(value: string) {
		if (value !== 'quick' && value !== 'standard') return;
		logMode = value;
		saved = false;

		if (!isEyeball && value === 'quick' && formMode === 'create') {
			const next = applyQuickModeDefaults({
				logMode,
				mode: qsoMode,
				band,
				rstSent,
				rstRcvd,
				power: optPower
			});
			qsoMode = next.mode;
			automaticMode = next.mode;
			band = next.band;
			rstSent = next.rstSent;
			rstRcvd = next.rstRcvd;
			optPower = next.power;
		}
	}

	function useNow() {
		timeOn = utcNow();
		saved = false;
	}

	function useFrequency(option: QuickFrequencyOption) {
		freq = option.freq;
		const detected = option.band ?? bandFromFrequency(option.freq);
		if (detected) band = detected;
		applyModeDefault(option.mode ?? modeForFrequency(radioQSOs, option.freq), true);
		saved = false;
	}

	function useReport(value: string) {
		rstSent = value;
		rstRcvd = value;
		saved = false;
	}

	function usePower(value: string) {
		optPower = value;
		saved = false;
	}

	function composeQuickComment(): string {
		return optComment.trim();
	}

	function buildFormData(): QSOInsert {
		const normalizedTimeOn = timeOn.includes('T')
			? timeOn
			: `${timeOn.replace(/\//g, '-')}T00:00:00Z`;

		return {
			profile_id: profileId,
			callsign: callsign.trim().toUpperCase(),
			time_on: normalizedTimeOn,
			time_off: timeOff || undefined,
			band: band.trim() || undefined,
			freq: freq.trim() ? Number(freq) : undefined,
			mode: qsoMode.trim() || undefined,
			rst_sent: rstSent || undefined,
			rst_rcvd: rstRcvd || undefined,
			is_eyeball: isEyeball,
			name: optName || undefined,
			qth: optQth || undefined,
			grid_square: optGrid || undefined,
			tx_pwr: optPower ? parseInt(optPower, 10) : undefined,
			comment: composeQuickComment() || undefined,
			prop_mode: optPropMode || undefined,
			submode: optSubmode || undefined,
			sat_name: optSatName || undefined,
			operator: optOperator || undefined,
			latitude: optLatitude ? parseFloat(optLatitude) : undefined,
			longitude: optLongitude ? parseFloat(optLongitude) : undefined,
			ant_az: optAntAz ? parseFloat(optAntAz) : undefined,
			ant_el: optAntEl ? parseFloat(optAntEl) : undefined,
			distance: optDistance ? parseFloat(optDistance) : undefined,
			dxcc: optDxcc ? parseInt(optDxcc, 10) : undefined,
			country: optCountry || undefined,
			cq_zone: optCqZone ? parseInt(optCqZone, 10) : undefined,
			itu_zone: optItuZone ? parseInt(optItuZone, 10) : undefined,
			cont: optCont || undefined,
			qsl_sent: optQslSent || undefined,
			qsl_sent_via: optQslSentVia || undefined,
			qsl_rcvd: optQslRcvd || undefined,
			qsl_rcvd_via: optQslRcvdVia || undefined,
			lotw_qsl_sent: optLotwQslSent || undefined,
			lotw_qsl_rcvd: optLotwQslRcvd || undefined,
			eqsl_qsl_sent: optEqslQslSent || undefined,
			eqsl_qsl_rcvd: optEqslQslRcvd || undefined
		};
	}

	async function handleSubmit(e: SubmitEvent) {
		e.preventDefault();
		if (submitting) return;
		errors = [];
		submitError = '';
		saved = false;

		const data = buildFormData();
		const result = validateQSO(data);
		if (!result.valid) {
			errors = result.errors;
			requestAnimationFrame(() => {
				validationRef?.focus();
				validationRef?.scrollIntoView({ behavior: 'smooth', block: 'center' });
			});
			return;
		}

		submitting = true;
		const requestId = ++submitRequestId;
		submitController = new AbortController();
		try {
			await onsubmit(data, submitController.signal);
			if (requestId !== submitRequestId) return;
			clearDraft();
			saved = true;
		} catch (error) {
			if (requestId !== submitRequestId) return;
			const appError = toAppError(error, 'save QSO');
			submitError = appError.kind === 'timeout' ? t.qso.requestTimedOut : t.qso.saveFailed;
			if (formMode === 'create') {
				errors = [{ field: '_submit', code: 'REQUIRED' }];
			}
		} finally {
			if (requestId === submitRequestId) {
				submitting = false;
				submitController = null;
			}
		}
	}

	function populateForm(data: QSO) {
		callsign = data.callsign ?? '';
		timeOn = data.time_on ?? '';
		band = data.band ?? '';
		freq = data.freq != null ? String(data.freq) : '';
		qsoMode = data.mode ?? '';
		rstSent = data.rst_sent ?? '';
		rstRcvd = data.rst_rcvd ?? '';
		isEyeball = data.is_eyeball ?? false;
		optName = data.name ?? '';
		optQth = data.qth ?? '';
		optGrid = data.grid_square ?? '';
		optPower = data.tx_pwr != null ? String(data.tx_pwr) : '';
		optComment = data.comment ?? '';
		optPropMode = data.prop_mode ?? '';
		timeOff = data.time_off ?? '';
		optSubmode = data.submode ?? '';
		optSatName = data.sat_name ?? '';
		optOperator = data.operator ?? '';
		optLatitude = data.latitude != null ? String(data.latitude) : '';
		optLongitude = data.longitude != null ? String(data.longitude) : '';
		optAntAz = data.ant_az != null ? String(data.ant_az) : '';
		optAntEl = data.ant_el != null ? String(data.ant_el) : '';
		optDistance = data.distance != null ? String(data.distance) : '';
		optDxcc = data.dxcc != null ? String(data.dxcc) : '';
		optCountry = data.country ?? '';
		optCqZone = data.cq_zone != null ? String(data.cq_zone) : '';
		optItuZone = data.itu_zone != null ? String(data.itu_zone) : '';
		optCont = data.cont ?? '';
		optQslSent = data.qsl_sent ?? '';
		optQslSentVia = data.qsl_sent_via ?? '';
		optQslRcvd = data.qsl_rcvd ?? '';
		optQslRcvdVia = data.qsl_rcvd_via ?? '';
		optLotwQslSent = data.lotw_qsl_sent ?? '';
		optLotwQslRcvd = data.lotw_qsl_rcvd ?? '';
		optEqslQslSent = data.eqsl_qsl_sent ?? '';
		optEqslQslRcvd = data.eqsl_qsl_rcvd ?? '';
	}

	$effect(() => {
		if (formMode === 'edit' && initialData) {
			populateForm(initialData);
		}
	});

	$effect(() => {
		if (formMode !== 'create' || logMode !== 'quick' || quickEquipmentDefaultsApplied) return;
		if (activeRigOptions.length === 0 && activeAntennaOptions.length === 0) return;

		const defaults = activeEquipmentDefaults(activeEquipment);
		quickMyRig ||= defaults.rig;
		quickMyAntenna ||= defaults.antenna;
		quickEquipmentDefaultsApplied = true;
	});

	function logAnother() {
		if (callsignContextTimer) clearTimeout(callsignContextTimer);
		callsignContextController?.abort();
		callsignContextRequestId += 1;
		callsign = '';
		callsignHistory = null;
		callsignPrefixMatch = null;
		callsignHistoryUnavailable = false;
		lookingUp = false;
		autofillName = undefined;
		autofillQth = undefined;
		autofillGrid = undefined;
		autofillCountry = undefined;
		autofillDxcc = undefined;
		autofillCqZone = undefined;
		autofillItuZone = undefined;
		autofillCont = undefined;
		isEyeball = false;
		band = logMode === 'quick' ? '70cm' : '';
		freq = '';
		qsoMode = logMode === 'quick' ? 'FM' : '';
		automaticMode = qsoMode || undefined;
		rstSent = logMode === 'quick' ? '59' : '';
		rstRcvd = logMode === 'quick' ? '59' : '';
		optName = '';
		optQth = '';
		optGrid = '';
		optPower = logMode === 'quick' ? '5' : '';
		optComment = '';
		optPropMode = '';
		timeOff = '';
		optSubmode = '';
		optSatName = '';
		optOperator = '';
		optLatitude = '';
		optLongitude = '';
		optAntAz = '';
		optAntEl = '';
		optDistance = '';
		optDxcc = '';
		optCountry = '';
		optCqZone = '';
		optItuZone = '';
		optCont = '';
		optQslSent = '';
		optQslSentVia = '';
		optQslRcvd = '';
		optQslRcvdVia = '';
		optLotwQslSent = '';
		optLotwQslRcvd = '';
		optEqslQslSent = '';
		optEqslQslRcvd = '';
		timeOn = utcNow();
		errors = [];
		saved = false;
	}

	async function handleDeleteConfirm() {
		await ondelete?.();
		clearDraft();
	}

	const numericType = $derived(formMode === 'create' ? 'number' : 'text');
</script>

{#snippet eyeballFields()}
	<FormInput label={t.qso.band} bind:value={band} />
	<FormInput label={t.qso.freq} bind:value={freq} placeholder={t.common.placeholder.freq}>
		{#snippet suffix()}
			<span class="text-[var(--text-body)]">{t.common.unit.mhz}</span>
		{/snippet}
	</FormInput>
	<FormInput label={t.qso.mode} bind:value={qsoMode} />
{/snippet}

<svelte:head>
	<title>{formMode === 'create' ? t.qso.newQSO : t.qso.editQSO}{SITE_CONFIG.pageTitleSuffix}</title>
</svelte:head>

{#if formMode === 'create' && saved}
	<PageHeader title={t.qso.newQSO} />
	<div class="flex flex-col items-center gap-[var(--space-4)] py-[var(--space-12)] sm:flex-row">
		<Button variant="primary" onclick={logAnother}>{t.qso.logAnother}</Button>
		<Button variant="secondary" onclick={() => goto(resolve('/qso'))}>{t.qso.viewList}</Button>
	</div>
{:else}
	{#if formMode === 'edit' && ondelete}
		<PageHeader title={t.qso.editQSO}>
			{#snippet action()}
				<Button
					variant="ghost"
					size="sm"
					onclick={() => {
						showDeleteConfirm = true;
					}}>{t.common.delete}</Button
				>
			{/snippet}
		</PageHeader>
	{:else}
		<PageHeader title={formMode === 'create' ? t.qso.newQSO : t.qso.editQSO} />
	{/if}

	{#if draftRestored}
		<p class="text-[var(--color-text-secondary)] text-[var(--text-body)]">{t.qso.draftRestored}</p>
	{/if}
	{#if !draftAvailable}
		<p class="text-[var(--color-status-invalid)] text-[var(--text-body)]">
			{t.qso.draftUnavailable}
		</p>
	{/if}
	{#if !quickStationPreferencesAvailable}
		<p class="text-[var(--color-status-invalid)] text-[var(--text-body)]">
			{t.qso.quickStationPreferencesUnavailable}
		</p>
	{/if}

	{#key formEpoch}
		<form
			novalidate
			onsubmit={handleSubmit}
			class="flex flex-col gap-[var(--space-6)] pb-24 lg:pb-6"
		>
			<div bind:this={validationRef} tabindex="-1">
				<ValidationErrors {errors} namespace="qso" />
			</div>

			{#if formMode === 'create'}
				<div>
					<SegmentedToggle
						options={logModeOptions}
						value={logMode}
						onchange={handleLogModeChange}
					/>
				</div>
			{/if}

			<FormToggle
				label="{t.qso.eyeball} - {t.qso.eyeballDescription}"
				checked={isEyeball}
				onchange={(val) => {
					isEyeball = val;
					saved = false;
				}}
			/>

			{#if formMode === 'create' && logMode === 'quick'}
				<div class="grid grid-cols-1 gap-[var(--space-4)] sm:grid-cols-2">
					<div class="sm:col-span-2">
						<FormInput
							label={t.qso.callsign}
							value={callsign}
							placeholder={t.common.placeholder.callsign}
							required={true}
							oninput={handleCallsignInput}
						/>
						{#if lookingUp || callsignContextLines.length > 0 || callsignHistoryUnavailable}
							<div
								class="mt-[var(--space-2)] flex flex-col gap-[var(--space-1)] text-[var(--color-text-muted)] text-[var(--text-body)]"
							>
								{#if lookingUp}
									<span class="inline-flex items-center gap-[var(--space-1)]">
										<LoadingSpinner size="sm" />
										{t.qso.callsignHistoryLoading}
									</span>
								{/if}
								{#each callsignContextLines as line (line)}
									<span>{line}</span>
								{/each}
								{#if callsignHistoryUnavailable}
									<span class="text-[var(--color-status-invalid)]">
										{t.qso.callsignHistoryUnavailable}
									</span>
								{/if}
							</div>
						{/if}
					</div>

					<FormDate
						label={t.qso.date}
						value={datePart}
						required={true}
						onchange={handleDateChange}
					/>

					<div class="flex items-end gap-[var(--space-2)]">
						<div class="min-w-0 flex-1">
							<FormTime
								label={t.qso.time}
								value={timePart}
								required={true}
								onchange={handleTimeChange}
							/>
						</div>
						<Button variant="secondary" onclick={useNow}>{t.qso.now}</Button>
					</div>

					{#if isEyeball}
						{@render eyeballFields()}
					{:else}
						<FormSelect
							label={t.qso.band}
							value={band}
							options={bandOptions}
							placeholder={t.common.select.band}
							required={true}
							onchange={handleBandChange}
						/>

						<FormInput
							label={t.qso.freq}
							value={freq}
							placeholder={t.common.placeholder.freq}
							oninput={handleFreqInput}
						>
							{#snippet suffix()}
								<span class="text-[var(--text-body)]">{t.common.unit.mhz}</span>
							{/snippet}
						</FormInput>

						<div class="flex flex-col gap-[var(--space-2)] sm:col-span-2">
							<span
								class="font-medium tracking-[0.05em] text-[var(--color-text-muted)] text-[var(--text-body)] uppercase"
							>
								{t.qso.recentFrequencies}
							</span>
							<div class="flex flex-wrap gap-[var(--space-2)]">
								{#each recentFrequencyOptions as option (option.freq)}
									<button
										type="button"
										class="flex items-center gap-[var(--space-1)] border border-[var(--color-border)] px-[var(--space-2)] py-[var(--space-1)] font-mono text-[var(--color-text-secondary)] text-[var(--text-body)] transition-colors hover:border-[var(--color-border-hover)] hover:text-[var(--color-text-primary)]"
										onclick={() => useFrequency(option)}
									>
										<span>{option.freq}</span>
										{#if option.mode}
											<span class="text-[var(--color-text-muted)]">{option.mode}</span>
										{/if}
									</button>
								{/each}
							</div>
						</div>

						<FormSelect
							label={t.qso.mode}
							value={qsoMode}
							options={modeOptions}
							placeholder={t.common.select.mode}
							onchange={handleModeChange}
						/>
					{/if}
					<div class="grid grid-cols-2 gap-[var(--space-4)] sm:col-span-2">
						<FormInput
							label={t.qso.rstSent}
							value={rstSent}
							oninput={(v) => {
								rstSent = v;
								saved = false;
							}}
						/>
						<FormInput
							label={t.qso.rstRcvd}
							value={rstRcvd}
							oninput={(v) => {
								rstRcvd = v;
								saved = false;
							}}
						/>
					</div>

					<div class="flex flex-col gap-[var(--space-2)] sm:col-span-2">
						<span
							class="font-medium tracking-[0.05em] text-[var(--color-text-muted)] text-[var(--text-body)] uppercase"
						>
							{t.qso.commonReports}
						</span>
						<div class="flex flex-wrap gap-[var(--space-2)]">
							{#each QUICK_RST_VALUES as option (option)}
								<button
									type="button"
									class="border border-[var(--color-border)] px-[var(--space-2)] py-[var(--space-1)] font-mono text-[var(--color-text-secondary)] text-[var(--text-body)] transition-colors hover:border-[var(--color-border-hover)] hover:text-[var(--color-text-primary)]"
									onclick={() => useReport(option)}
								>
									{option}
								</button>
							{/each}
						</div>
					</div>

					<FormInput
						label={t.qso.power}
						value={optPower}
						placeholder={t.common.unit.watts}
						oninput={usePower}
					/>

					<FormInput
						label={t.qso.qth}
						bind:value={optQth}
						placeholder={profileQth || t.common.placeholder.qth}
					/>

					<div class="flex flex-col gap-[var(--space-2)] sm:col-span-2">
						<span
							class="font-medium tracking-[0.05em] text-[var(--color-text-muted)] text-[var(--text-body)] uppercase"
						>
							{t.qso.commonPower}
						</span>
						<div class="flex flex-wrap gap-[var(--space-2)]">
							{#each powerOptions as option (option)}
								<button
									type="button"
									class="border border-[var(--color-border)] px-[var(--space-2)] py-[var(--space-1)] font-mono text-[var(--color-text-secondary)] text-[var(--text-body)] transition-colors hover:border-[var(--color-border-hover)] hover:text-[var(--color-text-primary)]"
									onclick={() => usePower(option)}
								>
									{option}
									{t.common.unit.watts}
								</button>
							{/each}
						</div>
					</div>
				</div>

				<CollapsibleSection title={t.qso.quickStationContext} open>
					<div class="grid grid-cols-1 gap-[var(--space-4)] sm:grid-cols-2">
						<FormInput label={t.qso.myRig} bind:value={quickMyRig} />
						<FormInput label={t.qso.myAntenna} bind:value={quickMyAntenna} />

						{#if activeRigOptions.length > 0}
							<div class="flex flex-wrap gap-[var(--space-2)] sm:col-span-2">
								{#each activeRigOptions as option (option)}
									<button
										type="button"
										class="border border-[var(--color-border)] px-[var(--space-2)] py-[var(--space-1)] text-[var(--color-text-secondary)] text-[var(--text-body)] transition-colors hover:border-[var(--color-border-hover)] hover:text-[var(--color-text-primary)]"
										onclick={() => {
											quickMyRig = option;
											saved = false;
										}}
									>
										{option}
									</button>
								{/each}
							</div>
						{/if}

						{#if activeAntennaOptions.length > 0}
							<div class="flex flex-wrap gap-[var(--space-2)] sm:col-span-2">
								{#each activeAntennaOptions as option (option)}
									<button
										type="button"
										class="border border-[var(--color-border)] px-[var(--space-2)] py-[var(--space-1)] text-[var(--color-text-secondary)] text-[var(--text-body)] transition-colors hover:border-[var(--color-border-hover)] hover:text-[var(--color-text-primary)]"
										onclick={() => {
											quickMyAntenna = option;
											saved = false;
										}}
									>
										{option}
									</button>
								{/each}
							</div>
						{/if}
					</div>
				</CollapsibleSection>

				<FormTextarea label={t.qso.quickNotes} bind:value={optComment} rows={3} />
			{:else}
				<div class="grid grid-cols-1 gap-[var(--space-4)] sm:grid-cols-2">
					<div class="sm:col-span-2">
						<FormInput
							label={t.qso.callsign}
							value={callsign}
							placeholder={t.common.placeholder.callsign}
							required={true}
							oninput={handleCallsignInput}
						/>
						{#if lookingUp || callsignContextLines.length > 0 || callsignHistoryUnavailable}
							<div
								class="mt-[var(--space-2)] flex flex-col gap-[var(--space-1)] text-[var(--color-text-muted)] text-[var(--text-body)]"
							>
								{#if lookingUp}
									<span class="inline-flex items-center gap-[var(--space-1)]">
										<LoadingSpinner size="sm" />
										{t.qso.callsignHistoryLoading}
									</span>
								{/if}
								{#each callsignContextLines as line (line)}
									<span>{line}</span>
								{/each}
								{#if callsignHistoryUnavailable}
									<span class="text-[var(--color-status-invalid)]">
										{t.qso.callsignHistoryUnavailable}
									</span>
								{/if}
							</div>
						{/if}
					</div>

					<FormDate
						label={t.qso.date}
						value={datePart}
						required={true}
						onchange={handleDateChange}
					/>

					<FormTime
						label={t.qso.time}
						value={timePart}
						required={true}
						onchange={handleTimeChange}
					/>

					<FormDate label={t.qso.dateOff} value={datePartOff} onchange={handleDateOffChange} />

					<FormTime label={t.qso.timeOff} value={timePartOff} onchange={handleTimeOffChange} />

					{#if isEyeball}
						{@render eyeballFields()}
					{:else}
						{#if formMode === 'create'}
							<FormSelect
								label={t.qso.band}
								value={band}
								options={bandOptions}
								placeholder={t.common.select.band}
								required={true}
								onchange={handleBandChange}
							/>

							<FormInput
								label={t.qso.freq}
								value={freq}
								placeholder={t.common.placeholder.freq}
								oninput={handleFreqInput}
							>
								{#snippet suffix()}
									<span class="text-[var(--text-body)]">{t.common.unit.mhz}</span>
								{/snippet}
							</FormInput>
						{:else}
							<FormSelect
								label={t.qso.band}
								bind:value={band}
								options={bandOptions}
								placeholder={t.common.select.band}
								required={true}
							/>

							<FormInput
								label={t.qso.freq}
								value={freq}
								placeholder={t.common.placeholder.freq}
								oninput={handleFreqInput}
							>
								{#snippet suffix()}
									<span class="text-[var(--text-body)]">{t.common.unit.mhz}</span>
								{/snippet}
							</FormInput>
						{/if}

						{#if formMode === 'create'}
							<FormSelect
								label={t.qso.mode}
								value={qsoMode}
								options={modeOptions}
								placeholder={t.common.select.mode}
								onchange={handleModeChange}
							/>
						{:else}
							<FormSelect
								label={t.qso.mode}
								bind:value={qsoMode}
								options={modeOptions}
								placeholder={t.common.select.mode}
							/>
						{/if}
					{/if}
					<div class="grid grid-cols-2 gap-[var(--space-4)] sm:col-span-2">
						{#if formMode === 'create'}
							<FormInput
								label={t.qso.rstSent}
								value={rstSent}
								oninput={(v) => {
									rstSent = v;
									saved = false;
								}}
							/>
							<FormInput
								label={t.qso.rstRcvd}
								value={rstRcvd}
								oninput={(v) => {
									rstRcvd = v;
									saved = false;
								}}
							/>
						{:else}
							<FormInput label={t.qso.rstSent} bind:value={rstSent} />
							<FormInput label={t.qso.rstRcvd} bind:value={rstRcvd} />
						{/if}
					</div>
				</div>

				{#if formMode === 'create'}
					<CollapsibleSection title={t.qso.sectionDetails}>
						<div class="grid grid-cols-1 gap-[var(--space-4)] sm:grid-cols-2">
							<FormInput label={t.qso.name} bind:value={optName} />
							<FormInput label={t.qso.qth} bind:value={optQth} />
							<FormInput label={t.qso.gridSquare} bind:value={optGrid} />
							<FormInput
								label={t.qso.power}
								bind:value={optPower}
								placeholder={t.common.unit.watts}
							/>
							<FormInput label={t.qso.propMode} bind:value={optPropMode} />
							<FormInput label={t.qso.submode} bind:value={optSubmode} />
							<FormInput label={t.qso.satName} bind:value={optSatName} />
							<FormInput label={t.qso.operator} bind:value={optOperator} />
							<div class="sm:col-span-2">
								<FormInput label={t.qso.comment} bind:value={optComment} />
							</div>
						</div>
					</CollapsibleSection>
				{:else}
					<CollapsibleSection title={t.qso.optionalFields}>
						<div class="grid grid-cols-1 gap-[var(--space-4)] sm:grid-cols-2">
							<FormInput label={t.qso.name} bind:value={optName} />
							<FormInput label={t.qso.qth} bind:value={optQth} />
							<FormInput label={t.qso.gridSquare} bind:value={optGrid} />
							<FormInput
								label={t.qso.power}
								bind:value={optPower}
								placeholder={t.common.unit.watts}
							/>
							<FormInput label={t.qso.propMode} bind:value={optPropMode} />
							<div class="sm:col-span-2">
								<FormInput label={t.qso.comment} bind:value={optComment} />
							</div>
						</div>
					</CollapsibleSection>

					<CollapsibleSection title={t.qso.sectionDetails}>
						<div class="grid grid-cols-1 gap-[var(--space-4)] sm:grid-cols-2">
							<FormInput label={t.qso.submode} bind:value={optSubmode} />
							<FormInput label={t.qso.satName} bind:value={optSatName} />
							<FormInput label={t.qso.operator} bind:value={optOperator} />
						</div>
					</CollapsibleSection>
				{/if}

				<CollapsibleSection title={t.qso.sectionLocation}>
					<div class="grid grid-cols-1 gap-[var(--space-4)] sm:grid-cols-2">
						<FormInput label={t.qso.latitude} type={numericType} bind:value={optLatitude} />
						<FormInput label={t.qso.longitude} type={numericType} bind:value={optLongitude} />
						<FormInput label={t.qso.antAz} type={numericType} bind:value={optAntAz} />
						<FormInput label={t.qso.antEl} type={numericType} bind:value={optAntEl} />
						<FormInput label={t.qso.distance} type={numericType} bind:value={optDistance} />
					</div>
				</CollapsibleSection>

				<CollapsibleSection title={t.qso.sectionGeography}>
					<div class="grid grid-cols-1 gap-[var(--space-4)] sm:grid-cols-2">
						<FormInput label={t.qso.dxcc} type={numericType} bind:value={optDxcc} />
						<FormInput label={t.qso.country} bind:value={optCountry} />
						<FormInput label={t.qso.cqZone} type={numericType} bind:value={optCqZone} />
						<FormInput label={t.qso.ituZone} type={numericType} bind:value={optItuZone} />
						<FormSelect label={t.qso.continent} bind:value={optCont} options={contOptions} />
					</div>
				</CollapsibleSection>

				<CollapsibleSection title={t.qso.sectionQsl}>
					<div class="grid grid-cols-1 gap-[var(--space-4)] sm:grid-cols-2">
						<FormSelect label={t.qso.qslSent} bind:value={optQslSent} options={qslStatusOptions} />
						<FormSelect
							label={t.qso.qslSentVia}
							bind:value={optQslSentVia}
							options={qslViaOptions}
						/>
						<FormSelect label={t.qso.qslRcvd} bind:value={optQslRcvd} options={qslStatusOptions} />
						<FormSelect
							label={t.qso.qslRcvdVia}
							bind:value={optQslRcvdVia}
							options={qslViaOptions}
						/>
						<FormSelect
							label={t.qso.lotwQslSent}
							bind:value={optLotwQslSent}
							options={qslStatusOptions}
						/>
						<FormSelect
							label={t.qso.lotwQslRcvd}
							bind:value={optLotwQslRcvd}
							options={qslStatusOptions}
						/>
						<FormSelect
							label={t.qso.eqslQslSent}
							bind:value={optEqslQslSent}
							options={qslStatusOptions}
						/>
						<FormSelect
							label={t.qso.eqslQslRcvd}
							bind:value={optEqslQslRcvd}
							options={qslStatusOptions}
						/>
					</div>
				</CollapsibleSection>
			{/if}

			<div class="flex items-center gap-[var(--space-3)]">
				<Button type="submit" variant="primary" disabled={submitting}>
					{#if submitting}
						<LoadingSpinner size="sm" />
					{:else}
						{t.common.save}
					{/if}
				</Button>
				{#if formMode === 'edit'}
					<Button variant="ghost" onclick={() => goto(resolve('/qso'))}>{t.common.cancel}</Button>
				{/if}
			</div>
			{#if submitError}
				<p class="text-[var(--color-status-invalid)] text-[var(--text-body)]">{submitError}</p>
			{/if}
		</form>
	{/key}

	{#if formMode === 'edit' && ondelete}
		<ConfirmDialog
			bind:open={showDeleteConfirm}
			title={t.qso.deleteConfirm}
			message={t.qso.deleteMessage}
			confirmLabel={t.common.delete}
			cancelLabel={t.common.cancel}
			onconfirm={handleDeleteConfirm}
		/>
	{/if}
{/if}
