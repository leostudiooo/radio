export const EQUIPMENT_TYPES = [
	'transceiver',
	'receiver',
	'transmitter',
	'antenna',
	'amplifier',
	'filter',
	'other'
] as const;

export type EquipmentType = (typeof EQUIPMENT_TYPES)[number];

export interface Equipment {
	id: string;
	profile_id: string;
	name: string;
	type: EquipmentType;
	manufacturer?: string;
	model?: string;
	serial_number?: string;
	description?: string;
	is_active: boolean;
	created_at: string;
}

export type EquipmentInsert = Omit<Equipment, 'id' | 'created_at'>;

export type EquipmentUpdate = {
	[K in keyof Omit<EquipmentInsert, 'profile_id'>]?:
		| EquipmentInsert[K]
		| (undefined extends EquipmentInsert[K] ? null : never);
};
