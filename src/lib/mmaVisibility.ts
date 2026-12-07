import { isMmaTournament } from './mma.ts';
import type { ProductFeatureFlags } from '../types.ts';

/**
 * UFC/MMA is built but hidden from new entry points until the official launch.
 * Existing lobbies, pilot data and the MMA sync are untouched: this only
 * decides what a person can START (create a lobby, add a tournament, join
 * a public competition). Fails closed: no flag row, no flags loaded, or an
 * anonymous visitor all mean "hidden".
 */
export const MMA_UI_FLAG = 'mma_ui_enabled';

export const isMmaUiEnabled = (flags: ProductFeatureFlags | null | undefined) =>
  Boolean(flags?.[MMA_UI_FLAG]?.enabled);

export const filterMmaCatalog = <T extends { id: string; sport_id?: string }>(
  items: readonly T[],
  mmaUiEnabled: boolean
): T[] => (mmaUiEnabled ? [...items] : items.filter(item => !isMmaTournament(item.id, item.sport_id)));

export const filterMmaCompetitions = <T extends { format: string }>(
  items: readonly T[],
  mmaUiEnabled: boolean
): T[] => (mmaUiEnabled ? [...items] : items.filter(item => item.format !== 'mma'));
