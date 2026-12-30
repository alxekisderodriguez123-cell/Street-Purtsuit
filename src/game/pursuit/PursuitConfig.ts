import type { PoliceVehicleCategory, RaceDifficulty } from '../types';

export interface EscalationTierConfig {
  readonly level: 1 | 2 | 3 | 4;
  readonly label: string;
  readonly maxActiveUnits: number;
  readonly allowedCategories: readonly PoliceVehicleCategory[];
  readonly spawnCooldownSec: number;
  readonly paceFactor: number;
  readonly ramAggression: number;
  readonly weaponsAuthorized: boolean;
  readonly fireIntervalSec: number;
  readonly burstRounds: number;
  readonly hitProbability: number;
  readonly bulletDamage: number;
  readonly escalateAfterSec: number;
}

export const ESCALATION_TIERS: Record<1 | 2 | 3 | 4, EscalationTierConfig> = {
  1: {
    level: 1,
    label: 'NIVEL DE ALERTA 1',
    maxActiveUnits: 2,
    allowedCategories: ['toyota_interceptor'],
    spawnCooldownSec: 5.5,
    paceFactor: 0.90,
    ramAggression: 0.35,
    weaponsAuthorized: true,
    fireIntervalSec: 3.4,
    burstRounds: 2,
    hitProbability: 0.28,
    bulletDamage: 3.2,
    escalateAfterSec: 18,
  },
  2: {
    level: 2,
    label: 'NIVEL DE ALERTA 2',
    maxActiveUnits: 3,
    allowedCategories: ['toyota_interceptor', 'police_sports'],
    spawnCooldownSec: 4.5,
    paceFactor: 0.95,
    ramAggression: 0.58,
    weaponsAuthorized: true,
    fireIntervalSec: 2.5,
    burstRounds: 3,
    hitProbability: 0.36,
    bulletDamage: 3.6,
    escalateAfterSec: 38,
  },
  3: {
    level: 3,
    label: 'NIVEL DE ALERTA 3',
    maxActiveUnits: 4,
    allowedCategories: ['toyota_interceptor', 'police_sports', 'heavy_suv'],
    spawnCooldownSec: 3.8,
    paceFactor: 0.99,
    ramAggression: 0.80,
    weaponsAuthorized: true,
    fireIntervalSec: 1.9,
    burstRounds: 3,
    hitProbability: 0.44,
    bulletDamage: 3.9,
    escalateAfterSec: 65,
  },
  4: {
    level: 4,
    label: 'NIVEL DE ALERTA 4',
    maxActiveUnits: 5,
    allowedCategories: ['toyota_interceptor', 'police_sports', 'heavy_suv'],
    spawnCooldownSec: 3.0,
    paceFactor: 1.03,
    ramAggression: 0.96,
    weaponsAuthorized: true,
    fireIntervalSec: 1.45,
    burstRounds: 4,
    hitProbability: 0.50,
    bulletDamage: 4.2,
    escalateAfterSec: 9999,
  },
};

export const PURSUIT_DIFFICULTY_MULT: Record<RaceDifficulty, number> = {
  easy: 0.86,
  normal: 0.96,
  hard: 1.04,
  expert: 1.10,
};
